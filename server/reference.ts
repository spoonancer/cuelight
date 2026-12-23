import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { BlockList, isIPv6 } from 'node:net'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { EditError } from '../shared/edits.ts'
import { moments, pacing, type ReferenceState } from '../shared/reference.ts'
import { recipeFrom } from '../shared/recipe.ts'
import { groups, type Word } from '../shared/words.ts'
import type { Speech } from './captions.ts'
import { FFMPEG, probe, run } from './ffmpeg.ts'
import { beatsIn } from './listen.ts'
import { SETTINGS } from './paths.ts'

const HOME = process.env.CUELIGHT_REFERENCES ?? path.join(path.dirname(SETTINGS), 'references'), TOOLS = path.join(HOME, 'yt-dlp')
// Tests may swap in a stand-in on this computer.
const TEST = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.CUELIGHT_YTDLP_FROM ?? '') ? process.env.CUELIGHT_YTDLP_FROM! : '', FROM = TEST || 'https://github.com/yt-dlp/yt-dlp/releases'
const WIN = process.platform === 'win32', ASSET = WIN ? 'yt-dlp.exe' : process.platform === 'darwin' ? 'yt-dlp_macos' : process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux'
const LONGEST = 3600, KEEP = 12, GETTING = 'Getting yt-dlp, about 40 MB, the first time', TAG = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/, DAY = 86400000

type About = { id: string; url: string; title: string; by: string; site: string; license: string; description: string; chapters: { at: number; title: string }[]; file: string; seconds: number; width: number; height: number; fps: number; sound: boolean; cuts: number[]; tempo: number; said: Record<string, Word[]> }
type Job = { done: Promise<About>; stop: AbortController }
const r2 = (n: number) => Math.round(n * 100) / 100

const PRIVATE = new BlockList()
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const) PRIVATE.addSubnet(a, n, 'ipv4')
for (const [a, n] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) PRIVATE.addSubnet(a, n, 'ipv6')
/** Whether an address belongs to this computer or the network it is on. */
export const isPrivate = (ip: string) => { const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1]; return PRIVATE.check(v4 ?? ip, v4 || !isIPv6(ip) ? 'ipv4' : 'ipv6') }
/** Only ordinary web links. Nothing on this computer or its network can be reached through one. */
export async function publicLink(link: string): Promise<URL> {
  let u: URL; try { u = new URL(link.trim()) } catch { throw new EditError('That is not a link. Give the whole address, starting with https://.') }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new EditError('Only ordinary web links can be opened.')
  if (TEST) return u
  const found = await lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true }).catch(() => [])
  if (!found.length) throw new EditError(`${u.hostname} could not be found. Check the link and your internet connection.`)
  if (found.some(a => isPrivate(a.address))) throw new EditError('That link points to this computer or its own network, so it was not opened.')
  return u
}
/** yt-dlp starts a second program to do the work, so both have to go. */
function end(c: ChildProcess) { if (c.exitCode !== null || c.signalCode !== null || !c.pid) return; if (WIN) spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => c.kill()); else try { process.kill(-c.pid, 'SIGKILL') } catch { c.kill('SIGKILL') } }

/** Videos from the web that the assistants study. They are kept apart from projects and never become part of one. */
export class References {
  state: ReferenceState = { version: '', percent: null, job: null }
  #tell: () => void; #speech: Speech
  #jobs = new Map<string, Job>()
  #getting: Promise<void> | null = null
  #checked = 0
  #queue: Promise<unknown> = Promise.resolve()
  constructor(speech: Speech, tell: () => void) { this.#speech = speech; this.#tell = tell }
  #set(p: Partial<ReferenceState>) { this.state = { ...this.state, ...p }; this.#tell() }
  #exe(tag: string) { return path.join(TOOLS, `yt-dlp-${tag}${WIN ? '.exe' : ''}`) }

  async look() {
    try { const s = JSON.parse(await readFile(path.join(TOOLS, 'version.json'), 'utf8')); if (TAG.test(s.version) && (await stat(this.#exe(s.version))).size > 0) { this.#checked = Number(s.checked) || 0; this.#set({ version: s.version }) } } catch { /* not downloaded */ }
  }
  /** Gets the newest yt-dlp from its own GitHub page. Sites change often, and an old one stops working. */
  get() { return this.#getting ??= this.#get().finally(() => { this.#getting = null; if (this.state.percent !== null) this.#set({ percent: null }) }) }
  async #get() {
    const quiet = new AbortController(), wait = () => setTimeout(() => quiet.abort(), 30000); let timer = wait()
    const part = path.join(TOOLS, 'download.part'), lost = 'yt-dlp could not be downloaded. Check your internet connection and try again.'
    try {
      const at = await fetch(`${FROM}/latest`, { redirect: 'manual', signal: quiet.signal }).catch(() => null), tag = at?.headers.get('location')?.split('/').at(-1) ?? ''
      if (!TAG.test(tag)) throw new EditError(lost)
      if (tag !== this.state.version) {
        this.#set({ percent: 0 }); await mkdir(TOOLS, { recursive: true })
        const [sums, r] = await Promise.all([fetch(`${FROM}/download/${tag}/SHA2-256SUMS`, { signal: quiet.signal }).then(r => r.ok ? r.text() : ''), fetch(`${FROM}/download/${tag}/${ASSET}`, { signal: quiet.signal })]).catch(() => { throw new EditError(lost) })
        const want = sums.split('\n').map(l => l.trim().split(/\s+\*?/)).find(l => l[1] === ASSET)?.[0]
        if (!want || !r.ok || !r.body) throw new EditError(lost)
        const size = Number(r.headers.get('content-length')) || 0, hash = createHash('sha256'), tell = (percent: number) => this.#set({ percent, ...(this.state.job?.label === GETTING ? { job: { label: GETTING, percent } } : {}) }); let got = 0, last = 0
        await pipeline(r.body as unknown as AsyncIterable<Uint8Array>, async function* (from) { for await (const c of from) { clearTimeout(timer); timer = wait(); hash.update(c); got += c.length; const p = size ? Math.min(99, Math.floor(got / size * 100)) : 0; if (p !== last) tell(last = p); yield c } }, createWriteStream(part)).catch(() => { throw new EditError(lost) })
        if (hash.digest('hex') !== want) throw new EditError('The download did not match the original yt-dlp, so it was thrown away. Try again.')
        await chmod(part, 0o755); await rename(part, this.#exe(tag))
        const old = this.state.version; this.#set({ version: tag, percent: null }); if (old) await rm(this.#exe(old), { force: true }).catch(() => {})
      }
      this.#checked = Date.now(); await writeFile(path.join(TOOLS, 'version.json'), JSON.stringify({ version: tag, checked: this.#checked }))
    } finally { clearTimeout(timer); await rm(part, { force: true }).catch(() => {}) }
  }
  /** Takes yt-dlp and every reference off this computer. */
  async remove() {
    for (const j of this.#jobs.values()) j.stop.abort()
    await Promise.allSettled([...this.#jobs.values()].map(j => j.done)); await this.#getting?.catch(() => {})
    await rm(HOME, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); this.#checked = 0; this.#set({ version: '', job: null })
  }
  close() { for (const j of this.#jobs.values()) j.stop.abort() }

  #fetch(url: string, dir: string, signal: AbortSignal) {
    // It is only looked at and listened to, so a small version does, and arrives several times sooner.
    const args = ['--ignore-config', '--no-plugin-dirs', '--no-remote-components', '--no-js-runtimes', '--js-runtimes', `node:${process.execPath}`, '--cache-dir', path.join(TOOLS, 'cache'), '--ffmpeg-location', FFMPEG,
      '--no-playlist', '--playlist-items', '1', '--match-filters', `!is_live & duration<=?${LONGEST}`, '--max-filesize', '800M', '-f', 'bv*+ba/b', '-S', 'res:480,+size,+br', '--merge-output-format', 'mp4/mkv', '--no-mtime', '--no-part', '--socket-timeout', '20',
      '--write-info-json', '--newline', '--progress-template', 'download:CL %(progress._percent_str)s', '-o', path.join(dir.replaceAll('%', '%%'), 'video.%(ext)s'), '-o', `infojson:${path.join(dir.replaceAll('%', '%%'), 'about')}`, '--', url]
    return new Promise<string>((ok, no) => {
      const c = spawn(this.#exe(this.state.version), args, { windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8' } })
      let said = '', err = '', timer: NodeJS.Timeout, quiet = false
      const halt = () => end(c), wait = () => { clearTimeout(timer); timer = setTimeout(() => { quiet = true; halt() }, 120000) }
      wait(); signal.addEventListener('abort', halt, { once: true }); if (signal.aborted) halt()
      c.stdout.on('data', d => { wait(); said = (said + d).slice(-20000); const p = [...String(d).matchAll(/CL\s+([\d.]+)%/g)].at(-1); if (p) this.#set({ job: { label: 'Downloading a reference video', percent: Math.floor(+p[1]) } }) })
      c.stderr.on('data', d => { wait(); err = (err + d).slice(-20000) })
      c.on('error', no); c.on('close', code => {
        clearTimeout(timer); signal.removeEventListener('abort', halt)
        if (signal.aborted) return no(new EditError('Stopped.'))
        if (quiet) return no(new EditError('The site stopped answering. Try again later.'))
        if (/does not pass filter/.test(said)) return no(new EditError('That video is live right now or longer than an hour, so it was not downloaded.'))
        if (/larger than max-filesize/.test(said)) return no(new EditError('That video is too large to download.'))
        if (code === 0) return ok(said)
        const why = err.split('\n').filter(l => l.startsWith('ERROR:')).at(-1)?.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '').replace(/\s*(Use --|See\s+http|please report this).*$/i, '').slice(0, 300) ?? ''
        if (!why) console.error(`yt-dlp: ${err.slice(-800)}`)
        no(Object.assign(new EditError(/sign in|log ?in|cookies|private|members|account/i.test(why) ? `The site only shows that video to people who are signed in, or thinks this is a bot. Cuelight never signs in for you. (${why})` : /unsupported url/i.test(why) ? 'No video was found at that link.' : `That video could not be downloaded.${why ? ` The site said: ${why}` : ''}`), { again: !/unsupported url|private/i.test(why) }))
      })
    })
  }
  async #make(id: string, url: string, signal: AbortSignal): Promise<About> {
    const dir = path.join(HOME, id), busy = (label: string) => this.#set({ job: { label, percent: null } })
    try {
      busy('Looking up a reference video')
      if (!this.state.version) {
        // The first video sets it up by itself. Stopping doesn't have to wait for that.
        busy(GETTING); await Promise.race([this.get(), new Promise((_, no) => { const off = () => no(new EditError('Stopped.')); signal.addEventListener('abort', off, { once: true }); if (signal.aborted) off() })])
        busy('Looking up a reference video')
      } else if (Date.now() - this.#checked > 3 * DAY) await this.get().catch(() => {})
      await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true })
      try { await this.#fetch(url, dir, signal) } catch (e) {
        // Often a site has changed and a newer yt-dlp already knows about it.
        const was = this.state.version; if (!(e as { again?: boolean }).again || signal.aborted) throw e
        await this.get().catch(() => {}); if (this.state.version === was) throw e
        await this.#fetch(url, dir, signal)
      }
      const file = (await readdir(dir)).find(f => /^video\.\w+$/.test(f)); if (!file) throw new EditError('No video was found at that link.')
      const i = JSON.parse(await readFile(path.join(dir, 'about.info.json'), 'utf8').catch(() => '{}')), v = await probe(path.join(dir, file)), line = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
      if (!v.hasVideo || !v.duration) throw new EditError('There is only sound at that link, no video.')
      busy('Studying a reference video')
      const [cuts, beat] = await Promise.all([this.#cuts(path.join(dir, file), signal), v.hasAudio ? beatsIn(path.join(dir, file)).catch(() => ({ tempo: 0 })) : { tempo: 0 }])
      if (signal.aborted) throw new EditError('Stopped.')
      const a: About = { id, url, title: line(i.title, 200) || 'Untitled', by: line(i.uploader ?? i.channel, 100), site: line(i.extractor_key, 40), license: line(i.license, 100), description: line(i.description, 600), chapters: (Array.isArray(i.chapters) ? i.chapters : []).slice(0, 60).map((c: any) => ({ at: r2(Number(c.start_time) || 0), title: line(c.title, 100) })),
        file, seconds: r2(v.duration), width: v.width, height: v.height, fps: v.fps ?? 0, sound: v.hasAudio, cuts, tempo: beat.tempo, said: {} }
      await rm(path.join(dir, 'about.info.json'), { force: true }); await this.#save(a); await this.#tidy(id); return a
    } catch (e) { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); throw e } finally { this.#set({ job: null }) }
  }
  #save(a: About) { return writeFile(path.join(HOME, a.id, 'about.json'), JSON.stringify(a)) }
  /** Only the latest ones are kept. */
  async #tidy(but: string) {
    const all = await Promise.all((await readdir(HOME)).filter(d => /^[0-9a-f]{10}$/.test(d)).map(async d => ({ d, at: (await stat(path.join(HOME, d, 'about.json')).catch(() => ({ mtimeMs: 0 }))).mtimeMs })))
    for (const { d } of all.sort((a, b) => b.at - a.at).slice(KEEP)) if (d !== but && !this.#jobs.has(d)) await rm(path.join(HOME, d), { recursive: true, force: true }).catch(() => {})
  }
  async #cuts(file: string, signal: AbortSignal) {
    const out = await new Promise<string>((ok, no) => {
      const c = spawn(FFMPEG, ['-v', 'error', '-nostdin', '-i', file, '-an', '-vf', "scale=240:-2,select='gt(scene,0.3)',metadata=print:file=-", '-f', 'null', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }), halt = () => c.kill(); let s = ''
      signal.addEventListener('abort', halt, { once: true }); c.stdout.on('data', d => { s += d }); c.on('error', no); c.on('close', () => { signal.removeEventListener('abort', halt); ok(s) })
    })
    const cuts: number[] = []; for (const m of out.matchAll(/pts_time:([\d.]+)/g)) if (+m[1] - (cuts.at(-1) ?? 0) > 0.15) cuts.push(r2(+m[1])); return cuts
  }
  async #read(id: string): Promise<About | null> { if (!/^[0-9a-f]{10}$/.test(id)) return null; try { return JSON.parse(await readFile(path.join(HOME, id, 'about.json'), 'utf8')) } catch { return null } }

  /** Downloads a video once and says how it is made. Null when it isn't ready within the time given: asking again carries on waiting. */
  async watch(link: string, language: string, wait: number, signal: AbortSignal) {
    const url = (await publicLink(link)).href, id = createHash('sha256').update(url).digest('hex').slice(0, 10)
    let j = this.#jobs.get(id)
    if (!j) {
      const stop = new AbortController(), done = this.#queue.catch(() => {}).then(async () => { if (stop.signal.aborted) throw new EditError('Stopped.'); return await this.#read(id) ?? await this.#make(id, url, stop.signal) })
      this.#queue = done; j = { done, stop }; this.#jobs.set(id, j)
      // The result, or what went wrong, stays long enough for someone who asks again.
      void done.catch(() => {}).then(() => setTimeout(() => { if (this.#jobs.get(id)?.done === done) this.#jobs.delete(id) }, wait < 600 ? 60000 : 0).unref())
    }
    const halt = () => j.stop.abort(); signal.addEventListener('abort', halt, { once: true })
    try {
      const work = (async () => { const a = await j.done; return this.#report(a, await this.#words(a, language, j.stop.signal)) })(); work.catch(() => {})
      let timer: NodeJS.Timeout; const late = new Promise<null>(ok => { timer = setTimeout(() => ok(null), wait * 1000) })
      return await Promise.race([work, late]).finally(() => clearTimeout(timer))
    } catch (e) { if (this.#jobs.get(id) === j) this.#jobs.delete(id); throw e } finally { signal.removeEventListener('abort', halt) }
  }
  #hearing = new Map<string, Promise<Word[] | null>>()
  /** What is said, or null when there is no model to listen with. */
  #words(a: About, language: string, signal: AbortSignal): Promise<Word[] | null> {
    if (!a.sound) return Promise.resolve([])
    if (a.said[language]) return Promise.resolve(a.said[language])
    if (!this.#speech.ready) return Promise.resolve(null)
    const key = `${a.id} ${language}`, going = this.#hearing.get(key); if (going) return going
    const job = this.#speech.hear(path.join(HOME, a.id, a.file), language, 'the reference video', signal).then(async h => { a.said[language] = h.words; await this.#save(a).catch(() => {}); return h.words }).finally(() => this.#hearing.delete(key))
    this.#hearing.set(key, job); return job
  }
  #lines(words: Word[], from = 0, to = Infinity) { return groups(words, 90).filter(g => g.at(-1)!.end > from && g[0].start < to).map(g => `[${r2(g[0].start)}] ${g.map(w => w.text).join(' ')}`) }
  async #report(a: About, words: Word[] | null) {
    const now = new Date(); await utimes(path.join(HOME, a.id, 'about.json'), now, now).catch(() => {})
    const { shots, pace } = pacing(a.cuts, a.seconds), all = words ? this.#lines(words) : [], said: string[] = []; let n = 0
    for (const l of all) { if ((n += l.length) > 16000) break; said.push(l) }
    return { about: { reference: a.id, title: a.title, by: a.by, site: a.site, license: a.license || 'not stated', seconds: a.seconds, size: `${a.width}x${a.height}`, fps: a.fps, description: a.description, chapters: a.chapters, shots, pace, cutsAt: a.cuts.slice(0, 200), tempo: a.tempo || null,
      said: words ? said : 'Not known: the model for listening is not downloaded. The user can get it in Settings > Local AI.', ...(words?.length ? { wordsPerMinute: Math.round(words.length / a.seconds * 60) } : {}), ...(said.length < all.length ? { more: 'The rest of what is said comes with look_at_reference, using from and to.' } : {}) },
      ...await this.#sheet(a, moments(a.cuts, 0, a.seconds, a.width >= a.height ? 20 : 24), a.width >= a.height ? 5 : 8) }
  }
  /** Chosen moments, or a closer look at one part of the video. */
  async view(id: string, o: { times?: number[]; from?: number; to?: number }) {
    const a = await this.#read(id); if (!a) throw new EditError('That reference is no longer kept. Call watch_reference with its link again.')
    if (o.times?.length) return this.#sheet(a, o.times.slice(0, 12).map(t => Math.min(t, a.seconds)), Math.min(o.times.length, a.width >= a.height ? 3 : 4))
    const from = Math.min(o.from ?? 0, a.seconds - 0.1), to = Math.min(a.seconds, Math.max(from + 0.1, o.to ?? a.seconds)), words = Object.values(a.said)[0]
    // Evenly spaced, because how something moves shows best at a steady beat.
    return { about: { from: r2(from), to: r2(to), cutsAt: a.cuts.filter(t => t >= from && t <= to), ...(words ? { said: this.#lines(words, from, to).slice(0, 150) } : {}) }, ...await this.#sheet(a, Array.from({ length: 12 }, (_, i) => r2(from + (to - from) * (i + 0.5) / 12)), a.width >= a.height ? 3 : 4) }
  }
  /** What a style keeps of a reference: how it was made, and six moments of it. */
  async study(id: string) {
    const a = await this.#read(id); if (!a) throw new EditError('That reference is no longer kept. Call watch_reference with its link again.')
    return { recipe: recipeFrom(a, pacing(a.cuts, a.seconds), Object.values(a.said)[0] ?? null), pictures: (await this.#grab(a, moments(a.cuts, 0, a.seconds, 6), 960)).filter(p => p !== null) }
  }
  async #grab(a: About, times: number[], width: number) {
    const file = path.join(HOME, a.id, a.file), pics: (Buffer | null)[] = []; let next = 0
    await Promise.all(Array.from({ length: 5 }, async () => { while (next < times.length) { const i = next++, r = await run(['-v', 'error', '-ss', String(Math.max(0, Math.min(times[i], a.seconds - 0.08))), '-i', file, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', '-'], 30000); pics[i] = r.code === 0 && r.stdout.length ? r.stdout : null } }))
    return pics
  }
  async #sheet(a: About, times: number[], across: number) {
    return { times, picture: await contactSheet(await this.#grab(a, times, Math.min(1280, Math.floor(1536 / across))), times, across, a.height / a.width) }
  }
}
/** One picture showing many moments, each labeled with its time. */
export async function contactSheet(pics: (Buffer | null)[], times: number[], across: number, ratio: number) {
  const gap = 6, w = Math.floor((1536 - gap * (across - 1)) / across), h = Math.round(w * ratio), rows = Math.ceil(times.length / across), c = createCanvas(w * across + gap * (across - 1), h * rows + gap * (rows - 1)), x = c.getContext('2d')
  x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height)
  for (const [i, p] of pics.entries()) {
    const l = (i % across) * (w + gap), t = Math.floor(i / across) * (h + gap), s = `${times[i]}s`; if (p) x.drawImage(await loadImage(p), l, t, w, h)
    x.font = '18px "CL Sans Semibold", sans-serif'; const wide = x.measureText(s).width + 12; x.fillStyle = 'rgba(0,0,0,.75)'; x.fillRect(l, t, wide, 26); x.fillStyle = '#fff'; x.fillText(s, l + 6, t + 19)
  }
  return (await c.encode('jpeg', 80)).toString('base64')
}
