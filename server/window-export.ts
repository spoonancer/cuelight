/**
 * Exports by drawing in a hidden window of the desktop app. It uses the same drawing engine and graphics card as the
 * preview. FFmpeg still reads the footage, mixes the sound and writes the file.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { WebSocket } from 'ws'
import type { FromWindow, Shoot, ToWindow } from '../shared/film.ts'
import type { LayerOf } from '../shared/schema.ts'
import { canRead, footage, outputSize, readColors } from './env.ts'
import { FFMPEG, stop } from './ffmpeg.ts'
import { countFrames, fileArgs, type Job } from './mux.ts'

/** The window couldn't do it, for a reason that has nothing to do with the video. Another way may still work. */
export class WindowFailed extends Error {}

export class WindowExport {
  readonly id = randomUUID()
  readonly job: Job
  readonly scale: number
  readonly done: Promise<void>
  #ok!: () => void
  #no!: (e: Error) => void
  #ff: ChildProcess | null = null
  #ws: WebSocket | null = null
  #tmp = ''
  #taken = 0
  #ended = false
  #over = false
  #err = ''
  #quiet: NodeJS.Timeout | undefined
  #progress: (done: number) => void
  /** The graphics card it is drawn with, once known. Empty when there isn't a real one. */
  card = ''

  /** For single pictures: when they are, and the pixels of each. */
  readonly times?: number[]
  readonly pictures: Buffer[] = []

  constructor(job: Job, progress: (done: number) => void, times?: number[]) {
    this.job = job; this.times = times; this.scale = outputSize(job.project, job.quality).scale; this.#progress = progress
    this.done = new Promise((ok, no) => { this.#ok = ok; this.#no = no })
    this.done.catch(() => {})
    this.#listen(times ? 12_000 : 20_000)
  }
  /** Gives up when nothing has happened for a while, so an export can never hang forever. */
  #listen(ms = this.times ? 20_000 : 90_000) { clearTimeout(this.#quiet); this.#quiet = setTimeout(() => this.#finish(new WindowFailed('The export window stopped answering.')), ms) }
  #finish(e?: Error) {
    if (this.#over) return
    this.#over = true; clearTimeout(this.#quiet)
    if (e && this.#ff) stop(this.#ff)
    this.#ws?.close()
    if (this.#tmp) void rm(this.#tmp, { recursive: true, force: true }).catch(() => {})
    if (e) this.#no(e); else this.#ok()
  }
  fail() { this.#finish(new WindowFailed('The export window could not be opened.')) }
  cancel() { this.#finish(new Error('cancelled')) }
  layer(id: string) { return this.job.project.layers.find((l): l is LayerOf<'video'> => l.id === id && l.type === 'video') }

  async connect(ws: WebSocket) {
    if (this.#ws || this.#over) return ws.close()
    this.#ws = ws
    ws.on('close', () => { if (!this.#ended) this.#finish(new WindowFailed('The export window closed.')) })
    ws.on('message', (d: Buffer, binary: boolean) => {
      if (this.#over) return
      this.#listen()
      if (binary) return this.#frame(d)
      const m = JSON.parse(String(d)) as FromWindow
      if ('error' in m) this.#finish(m.plugin ? new Error(String(m.error).slice(0, 400)) : new WindowFailed(m.error))
      else if ('end' in m) { this.#ended = true; if (this.times) this.#finish(); else this.#ff?.stdin?.end() }
      else { this.card = String(m.card).slice(0, 80); void this.#begin(m.begin).catch(e => this.#finish(e as Error)) }
    })
    const { project, from, transparent, encoder, format } = this.job, { scale, W, H } = outputSize(project, this.job.quality)
    await readColors(project)
    const videos: Shoot['videos'] = {}
    for (const l of project.layers) if (l.type === 'video' && canRead(project, l)) { const f = footage(project, l, scale)!; videos[l.id] = { width: f.width, height: f.height } }
    this.#send({ shoot: { project, from, total: this.times?.length ?? countFrames(this.job), times: this.times, scale, W, H, transparent, encode: !this.times && format === 'mp4' && encoder.id !== 'libx264', videos } })
  }
  #send(m: ToWindow) { if (this.#ws?.readyState === 1) this.#ws.send(JSON.stringify(m)) }
  async #begin(kind: 'h264' | 'rgba') {
    if (this.times) return this.#send({ taken: 0 })
    if (this.#ff) return
    const { W, H } = outputSize(this.job.project, this.job.quality), fps = String(this.job.project.settings.fps)
    this.#tmp = await mkdtemp(path.join(os.tmpdir(), 'cuelight-'))
    // Mixing the sound of a long video can take longer than the window may be quiet for.
    const busy = setInterval(() => { if (!this.#over) this.#listen() }, 15_000)
    const args = await fileArgs(this.job, this.#tmp, kind === 'h264' ? ['-fflags', '+genpts', '-framerate', fps, '-f', 'h264', '-i', 'pipe:0'] : ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', fps, '-i', 'pipe:0'], kind === 'h264').finally(() => clearInterval(busy))
    if (this.#over) return
    const ff = this.#ff = spawn(FFMPEG, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
    ff.stderr!.on('data', d => { this.#err = (this.#err + d).slice(-4000) })
    ff.stdin!.on('error', () => {})
    ff.on('error', e => this.#finish(e))
    ff.on('close', code => {
      if (code === 0 && this.#ended) return this.#finish()
      this.#finish(new Error(`Encoding stopped early. ${this.#err.trim().split('\n').slice(-3).join(' ')}`))
    })
    this.#send({ taken: 0 })
  }
  #frame(d: Buffer) {
    if (this.times) { this.pictures.push(d); return this.#send({ taken: this.pictures.length }) }
    this.#ff?.stdin?.write(d, () => { this.#taken++; this.#send({ taken: this.#taken }); if (this.#taken % 10 === 0) this.#progress(this.#taken) })
  }
}
