import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { DUCK } from '../shared/duck.ts'
import { EditError } from '../shared/edits.ts'
import { EFFECT_MODELS, EFFECT_SECONDS, estimate, letters, MAKERS, modelFor, MUSIC_MODELS, MUSIC_SECONDS, rateKey, remaining, savedMatch, soundKey, type SavedSound, type SoundModel, type SoundPrefs, type SoundRequest, type SoundState, type Voice } from '../shared/sound.ts'
import type { Asset } from '../shared/schema.ts'
import { effort, lengthOf, recipeSchema, render, wav } from '../shared/synth.ts'
import { probe, run } from './ffmpeg.ts'
import { Library } from './library.ts'
import { safeName } from './paths.ts'
import { saveSection, section } from './settings.ts'
import type { Store } from './store.ts'

type Json = Record<string, any>
type Reply = { status: number; headers: http.IncomingHttpHeaders; body: Buffer }
export type Placement = { start: number; volume?: number; fadeIn?: number; fadeOut?: number; duration?: number }
export type Item = SoundRequest & { at?: Placement[] }

// Tests may point this at a stand-in on this computer. The key can never be sent to any other address.
const local = process.env.CUELIGHT_ELEVENLABS ?? '', API = /^http:\/\/127\.0\.0\.1:\d+$/.test(local) ? local : 'https://api.elevenlabs.io'
const FALLBACK: SoundModel[] = [['eleven_v4', 'Eleven v4', 1, 10000], ['eleven_v4_turbo', 'Eleven v4 Turbo', 0.5, 10000], ['eleven_v3', 'Eleven v3', 1, 5000], ['eleven_multilingual_v2', 'Multilingual v2', 1, 10000]]
  .map(([id, name, rate, maxText]) => ({ id, name, rate, maxText, description: '' }) as SoundModel)
const DEFAULTS: SoundPrefs = { maker: '', effectModel: EFFECT_MODELS[0].id, musicModel: MUSIC_MODELS[0].id, speechModel: 'eleven_v4', voice: '', autoEffects: true, cap: 5000 }
/** Speech is marked as such, and music gets out of its way. */
const manners = (kind: string) => kind === 'speech' ? { voice: true } : kind === 'music' ? { duck: DUCK } : {}
const clip = (asset: Asset, name: string, at: Placement, kind: string) => { const len = asset.duration ?? 1; return { op: 'add_audio', clip: { assetId: asset.id, name, start: Math.max(0, at.start), duration: Math.max(0.05, Math.min(len, at.duration ?? len)), volume: at.volume ?? 1, fadeIn: at.fadeIn ?? 0, fadeOut: at.fadeOut ?? 0, ...manners(kind) } } }
const KINDS = { effect: 'sound effect', music: 'music', speech: 'voiceover' }

export class Sound {
  state: SoundState = { account: 'none', error: '', keyEnd: '', saved: 'session', tier: '', used: null, limit: null, resetsAt: null, missing: [], models: [], voices: [], prefs: DEFAULTS, rates: {}, working: [], library: [] }
  // Private to this class: it is never part of the state, a message, a log or a file.
  #key = ''
  #tell: () => void
  #store: Store
  #library = new Library()
  #reserved = 0
  #claude = { spent: 0, last: 0 }
  #slots = 2
  #waiting: (() => void)[] = []
  constructor(store: Store, tell: () => void) { this.#store = store; this.#tell = tell }
  #set(p: Partial<SoundState>) { this.state = { ...this.state, ...p }; this.#tell() }

  loadPrefs() {
    this.state = { ...this.state, prefs: this.#clean({ ...DEFAULTS, ...section('sound') as object }), rates: Object.fromEntries(Object.entries(section('rates') as object ?? {}).filter(([, v]) => typeof v === 'number' && v >= 0)) as Record<string, number> }
  }
  async loadLibrary() { await this.#library.load(); this.#set({ library: this.#library.list }) }
  async #keep(file: string, about: Parameters<Library['keep']>[1]) { const s = await this.#library.keep(file, about); this.#set({ library: this.#library.list }); return s }
  savedFile(id: string) { return this.state.library.find(s => s.id === id)?.file }
  async unsave(id: unknown) { try { await this.#library.remove(id) } finally { this.#set({ library: this.#library.list }) } }
  /** Keeps a sound that is already in the open project. */
  async save(assetId: unknown) {
    const a = this.#store.project.assets.find(a => a.id === assetId)
    if (a?.kind !== 'audio') throw new EditError('Choose a sound to save.')
    const there = this.state.library.find(s => s.id === a.library)
    if (there) return there
    const name = a.name.replace(/\.\w+$/, ''), s = await this.#store.using(() => this.#keep(path.join(this.#store.dir(), 'assets', a.file), { name, kind: 'other', text: name, seconds: a.duration ?? 0, key: '' }))
    this.#store.link(a.id, s.id); return s
  }
  /** Copies a kept sound into the open project. A project that already has it uses the one it has. */
  async #borrow(s: SavedSound) { return this.#store.project.assets.find(a => a.library === s.id) ?? await this.#store.importFile(this.#library.file(s), `${safeName(s.name, 'Sound')}${path.extname(s.file)}`, s.id) }
  /** Places kept sounds on the timeline as one step. This never costs credits and works without a key. */
  async place(items: { id: string; at: Placement[] }[], label: string, source: 'you' | 'claude') {
    const wanted = items.map(i => ({ ...i, saved: this.#library.find(i.id) })), out: { name: string; asset: Asset; at: Placement[]; kind: string }[] = []
    for (const w of wanted) out.push({ name: w.saved.name, asset: await this.#borrow(w.saved), at: w.at, kind: w.saved.kind })
    const edits = out.flatMap(o => o.at.map(at => clip(o.asset, o.name, at, o.kind)))
    if (edits.length) this.#store.edit(edits, label, source)
    return { sounds: out.map(o => ({ name: o.name, assetId: o.asset.id, seconds: Math.round((o.asset.duration ?? 0) * 100) / 100 })), creditsUsed: 0 }
  }
  /** Makes sounds from recipes, right here. This never costs credits and works without a key. */
  async code(items: { name: string; text: string; kind: 'effect' | 'music'; recipe: unknown; at: Placement[] }[], label: string, source: 'you' | 'claude') {
    const ready = items.map(i => {
      const r = recipeSchema.safeParse(i.recipe), name = i.name.trim().slice(0, 80) || 'Sound'
      if (!r.success) throw new EditError(`"${name}": ${r.error.issues.slice(0, 5).map(x => `${x.path.join('.') || 'recipe'} - ${x.message}`).join('; ')}`)
      if (lengthOf(r.data) > 60) throw new EditError(`"${name}" is longer than 60 seconds. Make a shorter one, with loop on if it should go on.`)
      if (effort(r.data) > 400) throw new EditError(`"${name}" has too many long parts. Use fewer or shorter ones.`)
      return { ...i, name, recipe: r.data, key: `code:${createHash('sha256').update(JSON.stringify(r.data)).digest('hex').slice(0, 32)}` }
    })
    const dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight-')), out: { name: string; asset: Asset; at: Placement[]; kind: string }[] = []
    try {
      for (const [n, i] of ready.entries()) {
        const had = this.state.library.find(s => s.key === i.key); let asset = had && await this.#borrow(had).catch(() => null)
        if (!asset) {
          // Lets everything else have a turn between sounds.
          await new Promise(ok => setImmediate(ok))
          const both = render(i.recipe), file = path.join(dir, `${n}.wav`)
          if (!both[0].some(v => Math.abs(v) > 0.01) && !both[1].some(v => Math.abs(v) > 0.01)) throw new EditError(`"${i.name}" came out silent. Check its volumes, filters and lengths.`)
          await writeFile(file, wav(both))
          const kept = await this.#keep(file, { name: i.name, kind: i.kind, text: i.text.trim().slice(0, 500) || i.name, seconds: both[0].length / 48000, key: i.key }).catch(e => { console.error(`The sound could not be saved to the library: ${(e as Error).message}`) })
          asset = await this.#store.importFile(file, `${safeName(i.name, 'Sound')}.wav`, kept?.id)
        }
        out.push({ name: i.name, asset, at: i.at, kind: i.kind })
      }
    } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}) }
    const edits = out.flatMap(o => o.at.map(at => clip(o.asset, o.name, at, o.kind)))
    if (edits.length) this.#store.edit(edits, label, source)
    return { sounds: out.map(o => ({ name: o.name, assetId: o.asset.id, seconds: Math.round((o.asset.duration ?? 0) * 100) / 100 })), creditsUsed: 0 }
  }
  /** Shows that a sound is being made, and keeps this project open until it is. */
  async during<T>(label: string, go: () => Promise<T>) {
    const id = randomUUID(); this.#set({ working: [...this.state.working, { id, label }] })
    try { return await go() } finally { this.#set({ working: this.state.working.filter(w => w.id !== id) }) }
  }
  #clean(p: Json): SoundPrefs {
    const s = (k: keyof SoundPrefs) => typeof p[k] === 'string' ? (p[k] as string).slice(0, 100) : String(DEFAULTS[k])
    return { maker: MAKERS.some(m => m[0] === p.maker) ? p.maker : '', effectModel: EFFECT_MODELS.some(m => m.id === p.effectModel) ? p.effectModel : DEFAULTS.effectModel, musicModel: MUSIC_MODELS.some(m => m.id === p.musicModel) ? p.musicModel : DEFAULTS.musicModel,
      speechModel: s('speechModel'), voice: s('voice'), autoEffects: p.autoEffects !== false, cap: Number.isFinite(p.cap) ? Math.min(1e6, Math.max(0, Math.round(p.cap))) : DEFAULTS.cap }
  }
  #savePrefs() { return saveSection({ sound: this.state.prefs, rates: this.state.rates }) }
  async setPrefs(p: Json) { this.#set({ prefs: this.#clean({ ...this.state.prefs, ...p }) }); await this.#savePrefs() }

  #ask(method: 'GET' | 'POST', url: string, body?: object, wait = 30000): Promise<Reply> {
    return new Promise((ok, no) => {
      const data = body && JSON.stringify(body), at = new URL(API + url)
      const req = (at.protocol === 'http:' ? http : https).request(at, { method, headers: { 'xi-api-key': this.#key, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
        const parts: Buffer[] = []
        res.on('data', d => parts.push(d)); res.on('error', no)
        res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }))
      })
      const timer = setTimeout(() => req.destroy(new Error('ElevenLabs took too long to answer.')), wait)
      req.on('close', () => clearTimeout(timer)); req.on('error', no); req.end(data)
    })
  }
  /** Turns an ElevenLabs error into something useful, without ever repeating the key. */
  #why(r: Reply): { code: string; text: string } {
    let d: Json | string = ''
    try { d = JSON.parse(r.body.toString()).detail ?? '' } catch { /* not JSON */ }
    if (Array.isArray(d)) d = d.map(x => x.msg).join(' ')
    const code = typeof d === 'object' ? String(d.code ?? d.status ?? '') : '', said = (typeof d === 'object' ? String(d.message ?? '') : d).replaceAll(this.#key || '\0', '[key]').slice(0, 300)
    if (/missing_permission/.test(code + said)) return { code: 'permission', text: `This key isn't allowed to do that. Turn the permission on for the key in ElevenLabs. ${said}`.trim() }
    if (/quota|insufficient/.test(code)) return { code: 'quota', text: 'There are not enough ElevenLabs credits left for this.' }
    if (r.status === 401) return { code: 'key', text: 'ElevenLabs didn\'t accept this key. Check that you copied all of it.' }
    if (r.status === 429) return { code: 'busy', text: 'ElevenLabs is busy or this plan is at its limit of sounds at once. Try again in a moment.' }
    return { code, text: said || `ElevenLabs returned an error (${r.status}).` }
  }

  /** Checks a key and loads what the account offers. A key that is refused is not kept. */
  async connect(key: string, saved: 'system' | 'session' = 'session', keepOnError = false) {
    key = key.trim()
    if (!/^[\w-]{16,200}$/.test(key)) throw new EditError('That doesn\'t look like an ElevenLabs API key.')
    const before = this.#key, state = this.state
    this.#key = key
    this.#set({ account: 'checking', error: '', keyEnd: key.slice(-4), saved })
    try { await this.refresh() }
    catch (e) {
      const text = (e as Error).message.replaceAll(key, '[key]')
      if (keepOnError) { this.#set({ account: 'error', error: text }); return }
      this.#key = before; const { working, library, prefs, rates } = this.state; this.#set({ ...state, working, library, prefs, rates }); throw new EditError(text)
    }
  }
  forget() { this.#key = ''; this.#set({ account: 'none', error: '', keyEnd: '', saved: 'session', tier: '', used: null, limit: null, resetsAt: null, missing: [], models: [], voices: [] }) }
  setSaved(saved: 'system' | 'session') { this.#set({ saved }) }

  async refresh() {
    if (!this.#key) return
    const [models, plan, voices] = await Promise.all([this.#ask('GET', '/v1/models'), this.#ask('GET', '/v1/user/subscription'), this.#ask('GET', '/v2/voices?page_size=100')])
    const missing: string[] = []
    for (const [r, what] of [[models, 'Models'], [plan, 'User'], [voices, 'Voices']] as const) {
      if (r.status === 200) continue
      const w = this.#why(r)
      if (w.code !== 'permission') throw new EditError(w.text)
      missing.push(what)
    }
    const next: Partial<SoundState> = { account: 'ready', error: '', missing }
    next.models = models.status !== 200 ? FALLBACK : (JSON.parse(models.body.toString()) as Json[]).filter(m => m.can_do_text_to_speech).map(m => ({
      id: String(m.model_id), name: String(m.name ?? m.model_id), description: String(m.description ?? ''), maxText: Number(m.maximum_text_length_per_request) || 5000,
      rate: (Number(m.model_rates?.character_cost_multiplier ?? m.token_cost_factor ?? 1)) * Number(m.model_rates?.cost_discount_multiplier ?? 1) }))
    if (plan.status === 200) Object.assign(next, this.#plan(JSON.parse(plan.body.toString())))
    if (voices.status === 200) {
      const list: Json[] = []
      let page = JSON.parse(voices.body.toString())
      for (let n = 0; ; n++) {
        list.push(...page.voices ?? [])
        if (!page.has_more || !page.next_page_token || n >= 9) break
        const r = await this.#ask('GET', `/v2/voices?page_size=100&next_page_token=${encodeURIComponent(page.next_page_token)}`)
        if (r.status !== 200) break
        page = JSON.parse(r.body.toString())
      }
      next.voices = [...new Map(list.map((v): [string, Voice] => [String(v.voice_id), { id: String(v.voice_id), name: String(v.name ?? 'Voice'),
        detail: [v.labels?.gender, v.labels?.age, v.labels?.accent, v.labels?.descriptive ?? v.labels?.use_case].filter(x => typeof x === 'string' && x).join(', ').replaceAll('_', ' '),
        preview: /^https:\/\//.test(v.preview_url ?? '') ? v.preview_url : '', rate: Math.max(1, Number(v.sharing?.rate) || 1) }])).values()]
    }
    const prefs = { ...this.state.prefs }
    if (!next.models.some(m => m.id === prefs.speechModel)) prefs.speechModel = (next.models.find(m => m.id === 'eleven_v4') ?? next.models[0])?.id ?? ''
    if (next.voices && !next.voices.some(v => v.id === prefs.voice)) prefs.voice = next.voices[0]?.id ?? ''
    this.#set({ ...next, prefs })
  }
  #plan(d: Json): Partial<SoundState> { return { tier: String(d.tier ?? ''), used: Number(d.character_count) || 0, limit: Number(d.character_limit) || 0, resetsAt: Number(d.next_character_count_reset_unix) || null } }
  async #credits() { const r = await this.#ask('GET', '/v1/user/subscription').catch(() => null); if (r?.status === 200) this.#set(this.#plan(JSON.parse(r.body.toString()))) }

  /** Called when a new message goes to the assistant, so its spending limit covers one request. */
  newRequest() { this.#claude = { spent: 0, last: Date.now() } }
  get busy() { return this.state.working.length > 0 }

  #check(r: Item, source: 'you' | 'claude') {
    const s = this.state
    if (s.account !== 'ready') throw new EditError(s.account === 'none' ? 'ElevenLabs is not connected. The user can add their API key in Cuelight under Sound > Account.' : s.error || 'Still connecting to ElevenLabs. Try again in a moment.')
    if (!(r.kind in KINDS)) throw new EditError('Choose effect, music or speech.')
    if (!r.text.trim()) throw new EditError(r.kind === 'speech' ? 'Write the words to speak.' : 'Describe the sound.')
    const [lo, hi] = r.kind === 'music' ? MUSIC_SECONDS : EFFECT_SECONDS
    if (r.kind !== 'speech' && r.seconds !== undefined && !(r.seconds >= lo && r.seconds <= hi)) throw new EditError(`The length of a ${KINDS[r.kind]} must be ${lo} to ${hi} seconds.`)
    const model = modelFor(s, r), known = r.kind === 'speech' ? s.models.find(m => m.id === model) : (r.kind === 'music' ? MUSIC_MODELS : EFFECT_MODELS).find(m => m.id === model)
    if (!known) throw new EditError(`There is no ${KINDS[r.kind]} model "${model}".`)
    if (r.kind === 'speech') {
      const voice = r.voice || s.prefs.voice, max = (known as SoundModel).maxText
      if (!voice || (s.voices.length && !s.voices.some(v => v.id === voice))) throw new EditError(voice ? `There is no voice "${voice}".` : 'Choose a voice first.')
      if (letters(r.text) > max) throw new EditError(`${known.name} takes up to ${max} characters at a time. Split the text.`)
    }
    const cost = estimate(s, r).credits, left = remaining(s)
    if (left !== null && cost > left - this.#reserved) throw new EditError(`This needs about ${cost} credits, and ${Math.max(0, left - this.#reserved)} are left. Nothing was generated.`)
    if (source === 'claude') {
      if (Date.now() - this.#claude.last > 10 * 60000) this.#claude.spent = 0
      if (this.#claude.spent + cost > s.prefs.cap) throw new EditError(`This would pass the user's limit of ${s.prefs.cap} ElevenLabs credits for one request to the assistant (${Math.round(this.#claude.spent)} used so far, this needs about ${cost}). Nothing was generated. Tell the user; they can raise the limit under Sound > Account.`)
      this.#claude = { spent: this.#claude.spent + cost, last: Date.now() }
    }
    this.#reserved += cost
    return cost
  }

  /** Generates every item, then places all of them on the timeline as one step that can be undone. */
  async generate(items: Item[], label: string, source: 'you' | 'claude') {
    const costs: number[] = [], checked: Item[] = [], out: { asset?: Asset; name: string; credits?: number; error?: string; item: Item; fromLibrary?: boolean }[] = []
    for (const item of items) {
      // The assistant asking for exactly the same sound again gets the one already paid for. A person may want another try at it.
      const had = source === 'claude' && item.text.trim() ? savedMatch(this.state, item) : undefined, asset = had && await this.#borrow(had).catch(() => null)
      if (asset) { out.push({ name: item.name?.trim() || had.name, asset, credits: 0, item, fromLibrary: true }); continue }
      try { costs.push(this.#check(item, source)); checked.push(item) } catch (e) { if (items.length === 1) throw e; out.push({ name: item.name || item.text.slice(0, 40), error: (e as Error).message, item }) }
    }
    out.push(...await Promise.all(checked.map(async (item, i) => {
      const name = item.name?.trim() || item.text.trim().replace(/\s+/g, ' ').slice(0, 40)
      try { return { name, item, ...await this.#make(item, name, costs[i], source) } }
      catch (e) { return { name, item, error: (e as Error).message.replaceAll(this.#key || '\0', '[key]') } }
      finally { this.#reserved -= costs[i] }
    })))
    const good = out.filter(o => o.asset)
    if (good.some(o => !o.fromLibrary)) await this.#credits()
    const edits = good.flatMap(o => (o.item.at ?? []).map(at => clip(o.asset!, o.name, at, o.item.kind)))
    if (edits.length) this.#store.edit(edits, label, source)
    if (items.length === 1 && out[0].error) throw new EditError(out[0].error)
    return { sounds: out.map(({ asset, name, credits, error, fromLibrary }) => error ? { name, error } : { name, assetId: asset!.id, seconds: Math.round((asset!.duration ?? 0) * 100) / 100, credits, ...(fromLibrary ? { fromLibrary } : {}) }), creditsUsed: good.reduce((n, o) => n + (o.credits ?? 0), 0), creditsLeft: remaining(this.state) }
  }

  async #make(r: Item, name: string, cost: number, source: 'you' | 'claude'): Promise<{ asset: Asset; credits: number }> {
    const id = randomUUID(), s = this.state, model = modelFor(s, r), key = rateKey(s, r)
    this.#set({ working: [...this.state.working, { id, label: name }] })
    if (this.#slots) this.#slots--; else await new Promise<void>(ok => this.#waiting.push(ok))
    try {
      const [url, body] = r.kind === 'speech' ? [`/v1/text-to-speech/${encodeURIComponent(r.voice || s.prefs.voice)}`, { text: r.text, model_id: model }]
        : r.kind === 'music' ? ['/v1/music', { prompt: r.text, music_length_ms: Math.round((r.seconds ?? 30) * 1000), model_id: model, force_instrumental: r.instrumental !== false }]
          : ['/v1/sound-generation', { text: r.text, model_id: model, loop: !!r.loop, ...(r.seconds ? { duration_seconds: r.seconds } : {}) }]
      let reply: Reply
      for (let n = 0; ; n++) {
        reply = await this.#ask('POST', url as string, body as object, 10 * 60000)
        // A refused request isn't charged, so waiting and trying again is safe. Anything else could be charged twice.
        if (reply.status !== 429 || n >= 3) break
        await new Promise(ok => setTimeout(ok, 1000 * 2 ** n))
      }
      if (reply.status !== 200) { if (source === 'claude') this.#claude.spent -= cost; throw new EditError(this.#why(reply).text) }
      const told = Number(reply.headers['character-cost']), credits = reply.headers['character-cost'] !== undefined && Number.isFinite(told) ? told : cost
      if (reply.headers['character-cost'] !== undefined && Number.isFinite(told)) {
        if (source === 'claude') this.#claude.spent += told - cost
        const units = r.kind === 'speech' ? letters(r.text) : r.seconds ?? 0
        if (told > 0 && units >= (r.kind === 'speech' ? 40 : 0.5)) { this.#set({ rates: { ...this.state.rates, [key]: told / units } }); void this.#savePrefs().catch(() => {}) }
      }
      const dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight-'))
      try {
        const file = path.join(dir, 'sound.mp3'), tight = path.join(dir, 'tight.wav')
        await writeFile(file, reply.body)
        let use = file
        if (r.kind === 'effect' && !r.loop) {
          // Effects often begin with a little silence, which would make a click land late.
          const cut = await run(['-v', 'error', '-y', '-i', file, '-af', 'silenceremove=start_periods=1:start_threshold=-48dB:detection=peak', tight])
          if (cut.code === 0 && ((await probe(tight).catch(() => null))?.duration ?? 0) > 0.08) use = tight
        }
        // Kept first, so a sound that was paid for is never lost, even if the project can't take it.
        const kept = await probe(use).then(p => this.#keep(use, { name, kind: r.kind, text: r.text.trim(), seconds: p.duration ?? 0, key: soundKey(s, r) })).catch(e => { console.error(`The sound could not be saved to the library: ${(e as Error).message}`) })
        return { asset: await this.#store.importFile(use, `${safeName(name, 'Sound')}${path.extname(use)}`, kept?.id), credits }
      } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}) }
    } finally {
      const next = this.#waiting.shift(); if (next) next(); else this.#slots++
      this.#set({ working: this.state.working.filter(w => w.id !== id) })
    }
  }
}
