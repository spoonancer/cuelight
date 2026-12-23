import { execFile, fork, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { EditError } from '../shared/edits.ts'
import { LOCAL_MODELS, modelFor, type LocalModel, type LocalState, type Role } from '../shared/local.ts'
import type { Ask } from './local-worker.ts'
import { script, SETTINGS } from './paths.ts'
import { app } from './settings.ts'

const MODELS = process.env.CUELIGHT_MODELS ?? path.join(path.dirname(SETTINGS), 'models')
// Tests may swap in stand-ins on this computer.
const TEST = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.CUELIGHT_MODELS_FROM ?? '') ? process.env.CUELIGHT_MODELS_FROM! : '', WORKER = process.env.CUELIGHT_LOCAL_WORKER
const SILENT = Number(process.env.CUELIGHT_LOCAL_SILENT) || 4 * 60000
const IDLE = Number(process.env.CUELIGHT_LOCAL_IDLE) || 5 * 60000
export type Heard = { language: string; words: { text: string; start: number; end: number }[] }
type Hooks = { percent?: (n: number) => void; text?: (s: string) => void; call?: (name: string, input: unknown) => Promise<unknown>; signal?: AbortSignal }

/** Memory a model may take, leaving room for the video itself. */
async function budget() {
  if (process.platform === 'darwin') return os.totalmem() * 0.45
  const card = await new Promise<number>(ok => execFile('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }, (e, out) => ok(e ? 0 : (parseInt(out) || 0) * 1048576)))
  return card > 5e9 ? card - 2.5e9 : os.totalmem() * 0.3
}
const sizeOf = (f: string) => stat(f).then(s => s.size, () => 0)

/** Models on this computer. Only one is ever in memory: another one that is needed, an export or a few quiet minutes unloads it. */
export class Local {
  state: LocalState = { models: LOCAL_MODELS.map(m => ({ id: m.id, ready: false, percent: null, part: 0, fits: true, best: false })), loaded: null, job: null }
  #tell: () => void
  #child: ChildProcess | null = null
  #queue: Promise<unknown> = Promise.resolve()
  #waiting = 0
  #idle: NodeJS.Timeout | undefined
  #getting = new Map<string, AbortController>()
  #ids = 0
  constructor(tell: () => void) { this.#tell = tell }
  #set(p: Partial<LocalState>) { this.state = { ...this.state, ...p }; this.#tell() }
  #model(id: string, p: Partial<LocalState['models'][number]>) { this.#set({ models: this.state.models.map(m => m.id === id ? { ...m, ...p } : m) }) }
  #file(m: LocalModel) { return path.join(MODELS, m.file) }
  #known(id: unknown) { const m = LOCAL_MODELS.find(m => m.id === id); if (!m) throw new EditError('That model isn\'t known.'); return m }

  async look() {
    const room = await budget(), best = (role: Role) => { const list = LOCAL_MODELS.filter(m => m.role === role).sort((a, b) => b.memory - a.memory); return (list.find(m => m.memory <= room * 0.7) ?? list.at(-1)!).id }
    const tops = [best('listen'), best('write')]
    const models = await Promise.all(LOCAL_MODELS.map(async m => ({ id: m.id, ready: await sizeOf(this.#file(m)) === m.size || (!!WORKER && await sizeOf(this.#file(m)) > 0), percent: null, part: await sizeOf(this.#file(m) + '.part'), fits: m.memory <= room, best: tops.includes(m.id) })))
    this.#set({ models })
  }
  /** The model a job would use, if one has been downloaded. */
  using(role: Role) { return modelFor(this.state, role, this.#chosen(role)) }
  #chosen(role: Role) { return role === 'write' ? app.localWriter : app.localListener }

  /** Downloads a model, carrying on from wherever an earlier download stopped. */
  async get(id: unknown) {
    const m = this.#known(id), to = this.#file(m), part = to + '.part'
    if (this.#getting.has(m.id) || this.state.models.find(x => x.id === m.id)?.ready) return
    const stop = new AbortController(), quiet = () => setTimeout(() => stop.abort(new Error('lost')), 45000); let timer = quiet()
    this.#getting.set(m.id, stop); this.#model(m.id, { percent: 0 })
    try {
      await mkdir(MODELS, { recursive: true })
      let got = await sizeOf(part)
      const disk = await statfs(MODELS)
      if (disk.bavail * disk.bsize < m.size - got + 1e9) throw new EditError(`There isn't enough free space. ${m.name} needs ${(m.size / 1e9).toFixed(1)} GB.`)
      if (got < m.size) {
        const r = await fetch(TEST ? `${TEST}/${m.file}` : m.url, { signal: stop.signal, headers: got ? { Range: `bytes=${got}-` } : {} })
        if (!r.ok || !r.body) throw new Error('lost')
        if (r.status !== 206) got = 0
        let last = -1; const model = (p: object) => this.#model(m.id, p)
        await pipeline(r.body as unknown as AsyncIterable<Uint8Array>, async function* (from) { for await (const c of from) { clearTimeout(timer); timer = quiet(); got += c.length; const percent = Math.min(99, Math.floor(got / m.size * 100)); if (percent !== last) { last = percent; model({ percent }) } yield c } }, createWriteStream(part, { flags: got ? 'a' : 'w' }), { signal: stop.signal })
      }
      clearTimeout(timer)
      const hash = createHash('sha256'); for await (const c of createReadStream(part)) hash.update(c)
      if (hash.digest('hex') !== m.sha256 && !TEST) { await rm(part, { force: true }); throw new EditError('The download was damaged, so it was thrown away. Try again.') }
      await rename(part, to); this.#model(m.id, { ready: true, percent: null, part: 0 })
    } catch (e) {
      this.#model(m.id, { percent: null, part: await sizeOf(part) })
      if (stop.signal.aborted && (stop.signal.reason as Error)?.message !== 'lost') return
      throw e instanceof EditError ? e : new EditError(`${m.name} could not be downloaded. Check your internet connection and try again. It carries on from where it stopped.`)
    } finally { clearTimeout(timer); this.#getting.delete(m.id) }
  }
  pause(id: unknown) { this.#getting.get(String(id))?.abort() }
  async remove(id: unknown) {
    const m = this.#known(id); this.pause(id)
    if (this.state.loaded === m.id) { if (this.state.job) throw new EditError(`${m.name} is in use. Wait for it to finish.`); await this.unload() }
    await rm(this.#file(m), { force: true }); await rm(this.#file(m) + '.part', { force: true }); this.#model(m.id, { ready: false, part: 0 })
  }

  /** Gives the memory back, unless something is still being worked on. */
  async unload(force = false) {
    if (!force && (this.state.job || this.#waiting)) return
    clearTimeout(this.#idle); const c = this.#child; this.#child = null
    if (c && c.exitCode === null && c.signalCode === null) await new Promise<void>(ok => { c.once('exit', () => ok()); c.kill('SIGKILL') })
    if (this.state.loaded) this.#set({ loaded: null })
  }
  async #load(m: LocalModel) {
    if (this.#child && this.state.loaded === m.id) return this.#child
    await this.unload(true)
    const file = WORKER ?? script('local-worker'), c = this.#child = fork(file, [m.role, this.#file(m)], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true })
    let err = ''; c.stderr!.on('data', d => { err = (err + d).slice(-1500) })
    await new Promise<void>((ok, no) => { c.once('error', no); c.once('exit', () => { console.error(`${m.name}: ${err}`); no(new EditError(`${m.name} could not start on this computer. Close other large apps and try again, or choose a smaller model in Settings > Local AI.`)) }); c.once('message', () => ok()) })
    c.once('exit', () => { if (this.#child === c) { this.#child = null; this.#set({ loaded: null }) } })
    this.#set({ loaded: m.id }); return c
  }
  /** Jobs wait for each other, so two models are never in memory together. */
  run<T>(role: Role, ask: Ask, label: string, on: Hooks = {}): Promise<T> {
    this.#waiting++
    const job = this.#queue.catch(() => {}).then(async () => {
      const m = modelFor(this.state, role, this.#chosen(role)); this.#waiting--
      if (on.signal?.aborted) throw new EditError('Stopped.')
      if (!m) throw new EditError(role === 'listen' ? 'The listening model isn\'t downloaded yet. The user can get it in Settings > Local AI.' : 'The local helper isn\'t downloaded yet. The user can get it in Settings > Local AI.')
      clearTimeout(this.#idle); this.#set({ job: { label, percent: null } })
      const stop = () => void this.unload(true); on.signal?.addEventListener('abort', stop)
      try {
        const c = await this.#load(m), id = ++this.#ids
        return await new Promise<T>((ok, no) => {
          // A model that says nothing at all for this long isn't coming back.
          let still: NodeJS.Timeout | undefined, dead = false; const quiet = () => { clearTimeout(still); if (ask.do !== 'listen') still = setTimeout(() => { dead = true; void this.unload(true) }, SILENT) }
          const gone = () => { done(); no(new EditError(on.signal?.aborted ? 'Stopped.' : dead ? `${m.name} got stuck, so it was stopped. Try again, or ask in a simpler way.` : `${m.name} stopped unexpectedly. Try again.`)) }, done = () => { clearTimeout(still); c.off('message', heard); c.off('exit', gone) }
          const heard = (r: { id?: number; value?: T; error?: string; percent?: number; text?: string; beat?: boolean; call?: number; name?: string; input?: unknown }) => {
            if (r.id !== id) return
            quiet()
            if (r.beat) return
            if (r.percent !== undefined) { this.#set({ job: { label, percent: Math.round(r.percent) } }); on.percent?.(r.percent) }
            else if (r.text !== undefined) on.text?.(r.text)
            else if (r.call !== undefined) void (on.call?.(r.name!, r.input) ?? Promise.resolve('')).catch(e => `Error: ${(e as Error).message}`).then(value => { if (c.connected) c.send({ answer: r.call, value }) })
            else { done(); if (r.error !== undefined) no(new EditError(r.error)); else ok(r.value as T) }
          }
          c.on('message', heard); c.once('exit', gone); quiet(); c.send({ id, ...ask })
        })
      } catch (e) { if (on.signal?.aborted) throw new EditError('Stopped.'); throw e }
      finally { on.signal?.removeEventListener('abort', stop); this.#set({ job: null }); this.#idle = setTimeout(() => void this.unload(), IDLE); this.#idle.unref() }
    })
    this.#queue = job; return job
  }
  close() { for (const a of this.#getting.values()) a.abort(); this.#child?.kill('SIGKILL') }
}
