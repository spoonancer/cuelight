import { stat } from 'node:fs/promises'
import path from 'node:path'
import { EditError, type Edit } from '../shared/edits.ts'
import { contentAt, fileAt } from '../shared/ramp.ts'
import { fromStage, isLive, poseAt } from '../shared/motion.ts'
import { spoken } from '../shared/duck.ts'
import { besides, joined, pausesIn, within, type Pause } from '../shared/pauses.ts'
import type { SavedCharacter } from '../shared/presets.ts'
import { beatsOf, recipeOf } from '../shared/recipe.ts'
import { moments } from '../shared/reference.ts'
import { tokensSchema, type Asset, type LayerOf, type Project, type Tokens } from '../shared/schema.ts'
import type { Word } from '../shared/words.ts'
import { assetPath } from './env.ts'
import type { Speech } from './captions.ts'
import { beatsIn, mouthsIn, peaksIn } from './listen.ts'
import type { Local } from './local.ts'
import { Characters, Styles } from './shelf.ts'
import type { Source, Store } from './store.ts'
import { follow, thinned } from './track.ts'
import { voiceIn } from './voice.ts'

const r3 = (n: number) => Math.round(n * 1000) / 1000
type Video = LayerOf<'video'>
type Spot = { video?: string; t: number; x: number; y: number; size?: number }

/** Bigger jobs that look or listen first and then edit: following a subject, cutting by words, lip-sync, styles and characters. */
export class Studio {
  styles = new Styles(); characters = new Characters()
  #store: Store; #speech: Speech; #local: Local; #library: () => { id: string; kind: string }[]
  constructor(store: Store, speech: Speech, local: Local, library: () => { id: string; kind: string }[]) { this.#store = store; this.#speech = speech; this.#local = local; this.#library = library }
  get #p() { return this.#store.project }
  /** Runs something slow, and stops if another project was opened meanwhile. */
  async #steady<T>(job: (p: Project) => Promise<T>): Promise<T> { const id = this.#p.id; return this.#store.using(async () => { const v = await job(this.#p); if (this.#p.id !== id) throw new EditError('Another project was opened meanwhile, so nothing was changed.'); return v }) }

  #videoAt(p: Project, s: Spot, not = ''): { l: Video; a: Asset; x: number; y: number; file: number } {
    const hits = p.layers.filter((l): l is Video => l.type === 'video' && l.id !== not && (s.video ? l.id === s.video : isLive(p, l, s.t))).reverse()
    if (s.video && !hits.length) throw new EditError(`"${s.video}" is not a video layer.`)
    for (const l of hits) {
      const a = p.assets.find(a => a.id === l.assetId), t = Math.min(l.start + l.duration - 0.01, Math.max(l.start, s.t))
      if (!a) continue
      const q = fromStage(l, poseAt(p, l, t), a, s.x, s.y)
      if (q.x < 0 || q.y < 0 || q.x > 1 || q.y > 1) { if (s.video) throw new EditError('That point is not on the video\'s picture. Read where the video sits with render_frames, and choose a point on it.'); continue }
      if (l.freeze !== null) throw new EditError('That video is a frozen frame, so nothing in it moves.')
      return { l, a, ...q, file: fileAt(l, t - l.start + l.trim) }
    }
    throw new EditError('There is no video at that point at that moment.')
  }
  async #follow(p: Project, s: Spot, not: string, signal?: AbortSignal) {
    const v = this.#videoAt(p, s, not), from = fileAt(v.l, v.l.trim), to = Math.min(v.a.duration ?? 1e9, fileAt(v.l, v.l.trim + v.l.duration)), size = Math.min(0.6, Math.max(0.03, s.size ? s.size / (Math.max(v.l.w, 1) * (v.l.scale || 1)) : 0.11))
    const got = await follow(assetPath(p, v.a.file), { width: v.a.width ?? 16, height: v.a.height ?? 9 }, { t: Math.min(to - 0.02, v.file), x: v.x, y: v.y, size }, from, to, signal)
    if (got.points.length < 2) throw new EditError('That could not be followed. Choose a spot with a clear shape or edge on it.')
    const at = (file: number) => r3(v.l.start + contentAt(v.l, file) - v.l.trim)
    return { ...v, ...got, range: { from: at(got.from), to: at(got.to) }, whole: got.from <= from + 0.3 && got.to >= to - 0.3 }
  }
  /** Makes a layer follow something in a video. */
  async pin(o: Spot & { layer: string; grow?: boolean }, source: Source, signal?: AbortSignal) {
    const l0 = this.#p.layers.find(l => l.id === o.layer)
    if (!l0 || l0.type === 'cursor') throw new EditError(`There is no layer "${o.layer}" that can follow something.`)
    const f = await this.#steady(p => this.#follow(p, o, o.layer, signal)), l = this.#p.layers.find(l => l.id === o.layer)
    if (!l) throw new EditError('The layer was deleted meanwhile.')
    this.#store.edit([{ op: 'update_layer', id: l.id, patch: { space: f.l.space, pin: { id: f.l.id, at: r3(f.file), size: o.grow === true, points: f.points } } }], `${l.name || l.id} follows a subject`, source)
    return { video: f.l.id, followed: f.range, lost: !f.whole, sure: Math.round(f.sure * 100) / 100 }
  }
  /** Moves the visible part of a video so that a subject stays in the middle, for turning wide footage into tall. */
  async reframe(o: Spot & { fill?: boolean }, source: Source, signal?: AbortSignal) {
    const f = await this.#steady(p => this.#follow(p, o, '', signal)), p = this.#p, l = p.layers.find((x): x is Video => x.id === f.l.id && x.type === 'video')
    if (!l) throw new EditError('The video was deleted meanwhile.')
    const { width: W, height: H } = p.settings, w = o.fill === false ? l.w : W, h = o.fill === false ? l.h - (l.look === 'window' ? 48 : 0) : H, k = Math.max(w / (f.a.width ?? 16), h / (f.a.height ?? 9)), dw = (f.a.width ?? 16) * k, dh = (f.a.height ?? 9) * k
    const line = (c: 1 | 2, room: number, size: number, full: number) => {
      if (full - size < 2) return []
      // The view follows slowly, the way a person holding a camera would.
      const raw = f.points.map(q => Math.min(1, Math.max(0, (q[c] * full - size / 2) / (full - size)))), n = raw.length, step = n > 1 ? (f.points[n - 1][0] - f.points[0][0]) / (n - 1) : 0.05, near = Math.max(1, Math.round(0.7 / step)), sum = [0]; raw.forEach(v => sum.push(sum.at(-1)! + v))
      const soft = raw.map((_, i) => { const a = Math.max(0, i - near), b = Math.min(n, i + near + 1); return (sum[b] - sum[a]) / (b - a) })
      return thinned(f.points.map((q, i): [number, number] => [contentAt(l, q[0]), soft[i]]), room).slice(0, 200)
    }
    const xs = line(1, 0.012, w, dw), ys = line(2, 0.012, h, dh), moves = (prop: 'focusX' | 'focusY', s: [number, number][]) => s.slice(1).map((q, i) => ({ prop, at: r3(Math.max(0, s[i][0])), duration: r3(Math.max(0.01, q[0] - s[i][0])), to: Math.round(q[1] * 1e4) / 1e4, ease: 'linear' }))
    this.#store.edit([{ op: 'update_layer', id: l.id, patch: { fit: 'cover', focusX: xs[0]?.[1] ?? 0.5, focusY: ys[0]?.[1] ?? 0.5, ...(o.fill === false ? {} : { look: 'plain', radius: 0, w: W, h: H, x: W / 2, y: H / 2, scale: 1, rotation: 0 }), animations: [...l.animations.filter(a => a.prop !== 'focusX' && a.prop !== 'focusY' && (o.fill === false || !['x', 'y', 'w', 'h', 'scale'].includes(a.prop))), ...moves('focusX', xs), ...moves('focusY', ys)].slice(0, 500) } }], 'Keep the subject in view', source)
    return { video: l.id, followed: f.range, lost: !f.whole }
  }

  async beats(assetId: string) {
    const a = this.#p.assets.find(a => a.id === assetId)
    if (!a || a.kind !== 'audio' && !a.hasAudio) throw new EditError('Choose a sound first.')
    const got = await this.#steady(p => beatsIn(assetPath(p, a.file)))
    if (got.beats.length < 4) throw new EditError('No steady beat was found in that sound.')
    this.#store.note(a.id, { beats: got.beats })
    return { tempo: got.tempo, beats: got.beats.length, seconds: got.beats }
  }

  #ears() { return !!this.#local.using('listen') }
  /** Words with their times, and the pauses and filler words between them that could go. Without a model for listening, only the quiet parts. */
  async transcript(language: string, o: { least?: number; keep?: number; fillers?: boolean } = {}, signal?: AbortSignal): Promise<{ words: Word[]; pauses: Pause[]; heard: boolean }> {
    const inside = (p: Project, list: Pause[]) => within(list, spoken(p, this.#library()).map(s => [s.start, s.end]), (o.least ?? 0.35) / 2)
    if (this.#ears()) { const words = await this.#speech.timeline(language, signal); return { words, pauses: inside(this.#p, pausesIn(words, this.#p.settings.duration, o)), heard: true } }
    return this.#steady(async p => {
      const all = spoken(p, this.#library()), loud: [number, number][] = []
      if (!all.length) throw new EditError('There is no speech to listen to. Add a video with sound, a voiceover or a recording first.')
      for (const s of all) for (const [a, b] of await voiceIn(assetPath(p, p.assets.find(a => a.id === s.assetId)!.file))) { const x = s.start + (a - s.from) / s.speed, y = s.start + (b - s.from) / s.speed; if (y > s.start && x < s.end) loud.push([Math.max(s.start, x), Math.min(s.end, y)]) }
      return { words: [], pauses: inside(p, pausesIn(joined(loud).map(([start, end]) => ({ text: 'x', start, end })), p.settings.duration, { ...o, fillers: false })), heard: false }
    })
  }
  /** Takes parts out of the whole video and closes the gaps, as one step. */
  cut(o: { remove?: [number, number][]; keep?: [number, number][] }, label: string, source: Source) {
    const end = this.#p.settings.duration, gone = o.keep?.length ? besides(o.keep, end) : joined((o.remove ?? []).map(([a, b]) => [Math.max(0, a), Math.min(end, b)]))
    const parts = gone.filter(([a, b]) => b - a >= 0.02), total = parts.reduce((n, [a, b]) => n + b - a, 0)
    if (!parts.length) throw new EditError('There is nothing to cut.')
    if (total > end - 0.1) throw new EditError('That would leave nothing of the video.')
    if (parts.length > 1000) throw new EditError('That is too many cuts at once.')
    this.#store.edit(parts.reverse().map(([from, to]): Edit => ({ op: 'cut_time', from: r3(from), to: r3(to) })), label, source)
    return { cuts: parts.length, seconds: r3(total), duration: this.#p.settings.duration }
  }
  async index(assetId: string, language: string) {
    const a = this.#p.assets.find(a => a.id === assetId)
    if (!a || a.kind !== 'audio' && !a.hasAudio) throw new EditError(`"${assetId}" is not a sound, or a video with sound.`)
    const file = assetPath(this.#p, a.file), [words, peaks] = await Promise.all([this.#ears() ? this.#speech.words(a.id, language) : [], this.#steady(() => peaksIn(file))]), loud = await voiceIn(file)
    return { asset: a.id, seconds: a.duration, times: 'seconds of the file itself, not of the timeline', words: words.map(w => [r3(w.start), r3(w.end), w.text]), pauses: pausesIn(words.length ? words : loud.map(([start, end]) => ({ text: 'x', start, end })), a.duration ?? 0, { fillers: words.length > 0 }), loudMoments: peaks, ...(words.length ? {} : { note: 'Only quiet and loud parts, because the model for listening is not downloaded. The user can get it in Settings > Local AI.' }) }
  }
  async lipsync(layer: string, clip: string, source: Source) {
    const l = this.#p.layers.find(l => l.id === layer), c = this.#p.audio.find(c => c.id === clip)
    if (l?.type !== 'character') throw new EditError(`"${layer}" is not a character.`)
    if (!clip) { this.#store.edit([{ op: 'update_layer', id: layer, patch: { voice: null } }], 'Stop lip-sync', source); return { bound: null } }
    if (!c) throw new EditError(`There is no audio clip "${clip}". The sound of a video has to be separated first, with detach_audio.`)
    const a = this.#p.assets.find(a => a.id === c.assetId)!, words = this.#ears() ? await this.#speech.words(a.id).catch(() => []) : [], cues = await this.#steady(p => mouthsIn(assetPath(p, a.file), words))
    this.#store.edit([{ op: 'update_layer', id: layer, patch: { voice: { clip, cues } } }, ...(c.voice ? [] : [{ op: 'update_audio', id: clip, patch: { voice: true } } as Edit])], `${l.name || l.cast.name} speaks ${c.name || 'a recording'}`, source)
    return { bound: clip, from: words.length ? 'words and loudness' : 'loudness' }
  }

  async applyStyle(id: string | null, restyle: boolean, source: Source) {
    const s = id ? await this.styles.find(id) : null
    this.#store.edit(this.styles.apply(this.#p, s, restyle), s ? `Apply the ${s.name} style` : 'Remove the style', source); return s
  }
  /** Exactly how the video was made. Speech is part of it when there is a model to listen with. */
  async recipe(signal?: AbortSignal) {
    const p = this.#p, said = this.#ears() && spoken(p, this.#library()).length ? await this.#speech.timeline('', signal).catch(e => { if (signal?.aborted) throw e; return null }) : null
    if (this.#p.id !== p.id) throw new EditError('Another project was opened meanwhile.')
    return recipeOf(p, said)
  }
  async saveStyle(o: { name: string; about: string; playbook: string; tokens?: { colors?: Partial<Tokens['colors']>; headingFont?: string; bodyFont?: string }; from?: { recipe: string; pictures: Buffer[] } }, pictures: (times: number[]) => Promise<Buffer[]>, source: Source) {
    const { name, about, playbook } = o, p = this.#p, made = Styles.of(p), { audio, pace } = made, d = p.settings.duration, tall = p.settings.height > p.settings.width, base = p.settings.style && (await this.styles.load()).find(s => s.id === p.settings.style!.id)
    const tokens = tokensSchema.parse({ ...made.tokens, ...(o.tokens?.headingFont ? { headingFont: o.tokens.headingFont } : {}), ...(o.tokens?.bodyFont ? { bodyFont: o.tokens.bodyFont } : {}), colors: { ...made.tokens.colors, ...o.tokens?.colors } })
    const text = playbook.trim() || base?.playbook.replace(/^# .*/, `# ${name}`) || `# ${name}\n\n${about || 'Made from a finished project.'}\n\n## Pacing\n- Something new starts about every ${pace} seconds.\n\n## Structure\n- Things arrive with "${tokens.motion.transition}".${tokens.motion.maxZoom ? `\n- The camera goes no closer than ${tokens.motion.maxZoom}×.` : ''}\n\n## Never\n- ${tall ? 'Never place text in the bottom 15% of a tall video.' : 'No text smaller than 40 pixels.'}`
    const s = await this.styles.save({ name, about, tokens, audio: { ...audio, sounds: base?.audio.sounds ?? {} }, playbook: text, recipe: o.from?.recipe ?? await this.recipe() }, o.from?.pictures ?? await pictures(moments(beatsOf(p).map(b => b.at), 0, d, 6)))
    // A style learned from someone else's video isn't what this project looks like, so the project stays as it is.
    if (!o.from) this.#store.edit([{ op: 'set_project', patch: { style: { id: s.id, name: s.name, tokens: s.tokens } } }], `Save the ${s.name} style`, source)
    return s
  }
  async spawn(o: { id?: string; cast?: SavedCharacter['cast']; at: number; layer?: Record<string, unknown> }, source: Source) {
    const c = o.id ? await this.characters.find(o.id) : null, cast = c ? await this.characters.ready(c, async (f, name) => (await this.#store.importFile(f, name)).id) : o.cast, id = `${(c?.name ?? 'character').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'character'}-${Math.random().toString(36).slice(2, 6)}`
    const p = this.#p, top = p.layers.at(-1)?.type === 'cursor' ? p.layers.length - 1 : undefined, H = p.settings.height
    this.#store.edit([{ op: 'add_layer', layer: { duration: Math.max(1, Math.min(8, p.settings.duration - o.at)), x: p.settings.width / 2, y: Math.round(H * 0.6), scale: Math.round(H * 0.72 / 560 * 100) / 100, enter: { preset: 'rise' }, ...o.layer, type: 'character', id, name: c?.name ?? cast?.name ?? 'Character', start: r3(o.at), cast, from: c?.id ?? '' }, index: top }], `Add ${c?.name ?? 'a character'}`, source)
    return { id }
  }
  async saveCharacter(o: { layer: string; name: string; id?: string; outfit: boolean }) {
    const l = this.#p.layers.find(l => l.id === o.layer)
    if (l?.type !== 'character') throw new EditError('Choose a character on the timeline first.')
    const p = this.#p, file = (id: string) => { const a = p.assets.find(a => a.id === id); return a ? assetPath(p, a.file) : null }
    const c = await this.#steady(() => this.characters.save({ id: o.id, name: o.name, base: o.outfit ? l.from : '', cast: l.cast }, file))
    this.#store.edit([{ op: 'update_layer', id: l.id, patch: { from: c.id } }], `Save ${c.name}`, 'you'); return c
  }
  async missing(p: Project) { return (await Promise.all(p.assets.map(async a => await stat(path.join(this.#store.dir(), 'assets', a.file)).then(f => f.size > 0, () => false) ? null : a))).filter(a => a !== null) }
}
