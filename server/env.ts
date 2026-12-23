import { existsSync } from 'node:fs'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createCanvas, GlobalFonts, ImageData, loadImage, Path2D, type Canvas } from '@napi-rs/canvas'
import type { LayerOf, Project } from '../shared/schema.ts'
import type { Env, Picture } from '../shared/render.ts'
import { renderAt } from '../shared/render.ts'
import { parseCube, work, type Fx, type Lut } from '../shared/fx.ts'
import { isLive } from '../shared/motion.ts'
import { fileAt, stretches } from '../shared/ramp.ts'
import { FFMPEG, FROM_HDR, guess, probe, run, stop } from './ffmpeg.ts'
import { FONTS, projectDir } from './paths.ts'

// The shared drawing code expects what a browser has.
;(globalThis as Record<string, unknown>).Path2D ??= Path2D

/** Same files the editor loads, so text wraps identically in the preview and the export. */
export const FONT_FILES: Record<string, string> = {
  'CL Sans Regular': 'inter-ui/web/Inter-Regular.woff2',
  'CL Sans Semibold': 'inter-ui/web/Inter-SemiBold.woff2',
  'CL Sans Heavy': 'inter-ui/web/Inter-ExtraBold.woff2',
  'CL Mono Regular': 'jetbrains-mono/fonts/webfonts/JetBrainsMono-Regular.woff2',
  'CL Mono Heavy': 'jetbrains-mono/fonts/webfonts/JetBrainsMono-Bold.woff2',
  'CL Serif Regular': '@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2',
  'CL Poster Regular': '@fontsource/anton/files/anton-latin-400-normal.woff2',
}
for (const [family, file] of Object.entries(FONT_FILES))
  if (!GlobalFonts.registerFromPath(path.join(FONTS, file), family)) throw new Error(`Could not load the font ${file}. Run npm install again.`)

const images = new Map<string, Picture>(), luts = new Map<string, Lut>()
export const assetPath = (p: Project, file: string) => path.join(projectDir(p.id), 'assets', path.basename(file))

/** A drawing made as code, drawn again at a larger size. Null when there is no code or no need. */
async function redrawn(p: Project, id: string, file: string, im: { width: number; height: number }, scale: number) {
  const sharp = Math.min(scale, 4096 / Math.max(im.width, im.height)), vector = path.join(path.dirname(assetPath(p, file)), `${id}.svg`)
  if (sharp <= 1.05 || !existsSync(vector)) return null
  const c = createCanvas(Math.round(im.width * sharp), Math.round(im.height * sharp)); c.getContext('2d').drawImage(await loadImage(vector), 0, 0, c.width, c.height)
  return c
}
/** An image for the export window: larger when it can be redrawn, otherwise the file as it is. */
export async function sharpImage(p: Project, id: string, scale: number): Promise<Buffer | string | null> {
  const a = p.assets.find(a => a.id === id && a.kind === 'image')
  if (!a) return null
  const file = assetPath(p, a.file), c = await loadImage(file).then(im => redrawn(p, id, a.file, im, scale)).catch(() => null)
  return c ? c.encode('png') : file
}

export class NodeEnv implements Env {
  #scratch = new Map<string, Canvas>()
  #frames = new Map<string, Picture>()
  project: Project
  constructor(project: Project) { this.project = project }

  picture(id: string) {
    const a = this.project.assets.find(a => a.id === id)
    return a ? images.get(assetPath(this.project, a.file)) ?? null : null
  }
  frame(l: LayerOf<'video'>) { return this.#frames.get(l.id) ?? null }
  setFrame(id: string, pic: Picture | null) { if (pic) this.#frames.set(id, pic) }
  scratch(slot: string, w: number, h: number) {
    let c = this.#scratch.get(slot)
    if (!c || c.width !== w || c.height !== h) this.#scratch.set(slot, c = createCanvas(w, h))
    const ctx = c.getContext('2d')
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h)
    return ctx as unknown as CanvasRenderingContext2D
  }
  lut(id: string) { const a = this.project.assets.find(a => a.id === id && a.kind === 'lut'); return a ? luts.get(assetPath(this.project, a.file)) ?? null : null }
  #worked: Canvas | null = null
  fx(src: CanvasRenderingContext2D, fx: Fx) {
    const from = src.canvas, done = work(src.getImageData(0, 0, from.width, from.height), fx)
    if (this.#worked?.width !== fx.w || this.#worked.height !== fx.h) this.#worked = createCanvas(fx.w, fx.h)
    this.#worked.getContext('2d').putImageData(new ImageData(done, fx.w, fx.h), 0, 0)
    return { source: this.#worked as unknown as CanvasImageSource, x: 0, y: 0 }
  }
  /** 3D needs a graphics card. A window of the app draws every picture that has some. */
  stage() { return null }
  /** Plugins are only ever run inside a window, where they are shut off from the computer. */
  plugin() { return 'waiting' as const }
  /** Drawings made as code are redrawn larger for a 2K or 4K export instead of being stretched. */
  async loadImages(scale = 1) {
    await Promise.all(this.project.assets.filter(a => a.kind === 'image' || a.kind === 'lut').map(async a => {
      const file = assetPath(this.project, a.file)
      if (a.kind === 'lut') { if (!luts.has(file)) try { luts.set(file, parseCube(await readFile(file, 'utf8'))) } catch { /* drawn without it */ } return }
      if (images.has(file)) return
      try {
        const im = await loadImage(file), c = await redrawn(this.project, a.id, a.file, im, scale)
        if (c) { images.set(file, { source: c as unknown as CanvasImageSource, width: c.width, height: c.height }); return }
        images.set(file, { source: im as unknown as CanvasImageSource, width: im.width, height: im.height })
      } catch { /* the layer shows "Image not found" */ }
    }))
  }
}

function pixels(data: Buffer, width: number, height: number, into?: Canvas): Picture {
  const c = into ?? createCanvas(width, height)
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height), 0, 0)
  return { source: c as unknown as CanvasImageSource, width, height }
}
const videoAsset = (p: Project, l: LayerOf<'video'>) => {
  const a = p.assets.find(a => a.id === l.assetId && a.kind === 'video')
  return a?.width && a.height ? { ...a, width: a.width, height: a.height } : null
}

/** The size of the finished video when its short side has this many pixels. */
export function outputSize(p: Project, quality: number) {
  const { width, height } = p.settings, scale = quality / Math.min(width, height), even = (n: number) => Math.round(n * scale / 2) * 2
  return { scale, W: even(width), H: even(height) }
}

const colors = new Map<string, { fix: string[]; older: boolean }>()
/** Looks up how each video's colors are stored. Needed once before reading any of them. */
export async function readColors(p: Project) {
  await Promise.all(p.assets.filter(a => a.kind === 'video').flatMap(a => [a.file, ...(a.original ? [a.original.file] : [])]).map(async f => {
    const file = assetPath(p, f)
    if (!colors.has(file)) { const info = await probe(file).catch(() => null); if (info?.hasVideo) colors.set(file, { fix: guess(info), older: info.older }) }
  }))
}
type Footage = { file: string; width: number; height: number; filter: string[]; duration?: number; older: boolean }
/** Which file to read for a layer and how large: the original only when the editing copy has too few pixels for the size being drawn. */
export function footage(p: Project, l: LayerOf<'video'>, scale: number): Footage | null {
  const a = videoAsset(p, l), o = a?.original
  if (!a) return null
  const how = (f: string) => colors.get(assetPath(p, f)), fix = (f: string) => how(f)?.fix ?? [], copy = { file: assetPath(p, a.file), width: a.width, height: a.height, filter: fix(a.file), older: !!how(a.file)?.older, duration: a.duration }
  if (!o) return copy
  const most = (prop: string, now: number) => Math.max(now, ...l.animations.filter(x => x.prop === prop).map(x => x.to))
  const zoom = l.space === 'screen' ? 1 : Math.max(1, ...p.camera.map(c => c.zoom)), k = most('scale', l.scale) * zoom * scale
  const need = Math.max(most('w', l.w) / a.width, most('h', l.h) / a.height) * k
  if (need <= 1.02) return copy
  const f = Math.min(1, a.width * need / o.width), even = (n: number) => Math.max(2, Math.round(n * f / 2) * 2), width = even(o.width), height = even(o.height)
  return { file: assetPath(p, o.file), width, height, duration: a.duration, older: !o.hdr && !!how(o.file)?.older, filter: [...fix(o.file), ...(o.hdr ? [FROM_HDR] : []), ...(width === o.width && height === o.height ? [] : [`scale=${width}:${height}:flags=lanczos`])] }
}

/** One frame of a video. A slow video's last frame can begin well before the file ends, so this steps back until there is one. */
async function grab(a: Footage, at: number): Promise<Picture | null> {
  const raw = await grabRaw(a, at, RGBA)
  return raw && pixels(raw, a.width, a.height)
}
// Left to convert by itself, FFmpeg forgets how the colors are stored.
const RGBA = { filter: ['scale=in_color_matrix=auto'], format: 'rgba', bytes: 4 }
/** What graphics cards take directly, at under half the size. */
const NV12 = { filter: ['scale=out_color_matrix=bt709:out_range=tv'], format: 'nv12', bytes: 1.5 }
/** The usual converter is right for everything, but several times slower at this one job. */
const converted = (a: Footage, as: typeof RGBA) => as === NV12 && a.older ? ['zscale=matrix=709:range=limited'] : as.filter
async function grabRaw(a: Footage, at: number, as: typeof RGBA): Promise<Buffer | null> {
  const end = a.duration ?? 1e9
  for (const back of [0.05, 0.12, 0.35, 1.1]) {
    const r = await run(['-ss', Math.max(0, Math.min(at, end - back)).toFixed(4), '-i', a.file, '-frames:v', '1', '-vf', [...a.filter, ...converted(a, as), `format=${as.format}`].join(','), '-f', 'rawvideo', '-'])
    if (r.stdout.length === a.width * a.height * as.bytes) return r.stdout
    if (at < end - 1.1) break
  }
  return null
}
/** Draws single frames out of order, for Claude's previews and snapshots. */
export async function still(p: Project, t: number, width: number): Promise<{ canvas: Canvas; env: NodeEnv }> {
  const env = new NodeEnv(p), scale = width / p.settings.width
  await Promise.all([env.loadImages(), readColors(p)])
  await Promise.all(p.layers.map(async l => {
    if (l.type !== 'video' || !isLive(p, l, t)) return
    const a = footage(p, l, scale)
    if (!a) return
    env.setFrame(l.id, await grab(a, startOf(l, t)))
  }))
  const canvas = createCanvas(Math.round(width), Math.round(p.settings.height * scale))
  renderAt(canvas.getContext('2d') as unknown as CanvasRenderingContext2D, env, p, t, scale)
  return { canvas, env }
}

const startOf = (l: LayerOf<'video'>, t: number) => Math.max(0, fileAt(l, t - l.start + l.trim))
/** When each moment of the file is shown, as a formula for FFmpeg. Halving it each time keeps long ones quick to work out. */
function pace(l: LayerOf<'video'>, t: number) {
  if (!l.ramp.length) return `PTS/${l.speed}`
  const begin = t - l.start + l.trim, from = startOf(l, t), list = stretches(l, begin, Math.max(begin, l.ramp.at(-1)!.at) + 1, 0.05), f = (n: number) => n.toFixed(5)
  const part = (lo: number, hi: number): string => {
    if (hi > lo) { const mid = (lo + hi + 1) >> 1; return `if(lt(T,${f(list[mid].file - from)}),${part(lo, mid - 1)},${part(mid, hi)})` }
    const s = list[lo]; return `(${f(s.from - begin)}+(T-(${f(s.file - from)}))/${f(s.speed)})`
  }
  return `'(${part(0, list.length - 1)})/TB'`
}
function decode(p: Project, l: LayerOf<'video'>, a: Footage, t: number, as: typeof RGBA) {
  const from = startOf(l, t)
  return spawn(FFMPEG, ['-v', 'error', '-nostdin', '-ss', from.toFixed(4), '-i', a.file, '-an',
    // Phones film at an uneven rate, so a gap before the first frame is filled instead of shifting everything after it.
    '-vf', [`setpts=${pace(l, t)}`, `fps=${p.settings.fps}:start_time=0`, ...a.filter, ...converted(a, as), `format=${as.format}`].join(','), '-f', 'rawvideo', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
}
/** Sends one layer's frames, in step with the export, to the window that draws them. Always at least one, if the file can be read. */
export async function sendFrames(p: Project, l: LayerOf<'video'>, t: number, scale: number, out: NodeJS.WritableStream) {
  const a = footage(p, l, scale)
  if (!a) return void out.end()
  const from = startOf(l, t)
  // The window keeps showing the last frame it was given.
  if (l.freeze !== null) { const one = await grabRaw(a, from, NV12); if (one) out.end(one); else out.end(); return }
  const child = decode(p, l, a, t, NV12)
  let sent = 0, gone = false
  out.on('close', () => { gone = true; stop(child) }); out.on('error', () => {})
  child.stdout!.on('data', (d: Buffer) => { sent += d.length })
  child.stdout!.pipe(out, { end: false })
  await new Promise<void>(ok => { child.on('error', () => ok()); child.on('close', () => ok()) })
  if (gone) return
  const one = sent ? null : await grabRaw(a, from, NV12)
  if (one) out.end(one); else out.end()
}

/** Decodes one video layer in step with the export. */
export class VideoReader {
  #child: ChildProcess | null = null
  #chunks: Buffer[] = []
  #have = 0
  #ended = false
  #wake: (() => void) | null = null
  #canvas: Canvas
  #last: Picture | null = null
  #size: number
  readonly width: number
  readonly height: number
  #still: () => Promise<Picture | null>
  constructor(p: Project, l: LayerOf<'video'>, firstFrameAt: number, scale = 1) {
    const a = footage(p, l, scale)!
    this.width = a.width; this.height = a.height; this.#size = a.width * a.height * 4
    this.#canvas = createCanvas(a.width, a.height)
    const from = startOf(l, firstFrameAt)
    this.#still = () => grab(a, from)
    if (l.freeze !== null) { this.#ended = true; return }
    this.#child = decode(p, l, a, firstFrameAt, RGBA)
    const out = this.#child.stdout!
    out.on('data', (d: Buffer) => { this.#chunks.push(d); this.#have += d.length; if (this.#have > this.#size * 4) out.pause(); this.#wake?.() })
    const end = () => { this.#ended = true; this.#wake?.() }
    out.on('end', end); this.#child.on('error', end)
  }
  /** The next frame; holds the last one once the file runs out. */
  async next(): Promise<Picture | null> {
    while (this.#have < this.#size && !this.#ended) await new Promise<void>(r => { this.#wake = r })
    // Starting past the end of the file shows its last frame, as the preview does.
    if (this.#have < this.#size) return this.#last ??= await this.#still()
    const all = this.#chunks.length === 1 ? this.#chunks[0] : Buffer.concat(this.#chunks)
    const rest = all.subarray(this.#size)
    this.#chunks = rest.length ? [rest] : []; this.#have = rest.length
    this.#child?.stdout!.resume()
    return this.#last = pixels(all.subarray(0, this.#size), this.width, this.height, this.#canvas)
  }
  close() { if (this.#child) stop(this.#child) }
}
export const canRead = (p: Project, l: LayerOf<'video'>) => videoAsset(p, l) !== null
