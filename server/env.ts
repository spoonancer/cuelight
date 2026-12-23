import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { createCanvas, GlobalFonts, ImageData, loadImage, type Canvas } from '@napi-rs/canvas'
import type { LayerOf, Project } from '../shared/schema.ts'
import type { Env, Picture } from '../shared/render.ts'
import { renderAt } from '../shared/render.ts'
import { isLive } from '../shared/motion.ts'
import { FFMPEG, run, stop } from './ffmpeg.ts'
import { FONTS, PROJECTS } from './paths.ts'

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

const images = new Map<string, Picture>()
export const assetPath = (p: Project, file: string) => path.join(PROJECTS, p.id, 'assets', path.basename(file))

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
  async loadImages() {
    await Promise.all(this.project.assets.filter(a => a.kind === 'image').map(async a => {
      const file = assetPath(this.project, a.file)
      if (images.has(file)) return
      try { const im = await loadImage(file); images.set(file, { source: im as unknown as CanvasImageSource, width: im.width, height: im.height }) }
      catch { /* the layer shows "Image not found" */ }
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

/** One frame of a video. A slow video's last frame can begin well before the file ends, so this steps back until there is one. */
async function grab(p: Project, a: NonNullable<ReturnType<typeof videoAsset>>, at: number): Promise<Picture | null> {
  const end = a.duration ?? 1e9
  for (const back of [0.05, 0.12, 0.35, 1.1]) {
    const r = await run(['-ss', Math.max(0, Math.min(at, end - back)).toFixed(4), '-i', assetPath(p, a.file), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])
    if (r.stdout.length === a.width * a.height * 4) return pixels(r.stdout, a.width, a.height)
    if (at < end - 1.1) break
  }
  return null
}
/** Draws single frames out of order, for Claude's previews and snapshots. */
export async function still(p: Project, t: number, width: number): Promise<{ canvas: Canvas; env: NodeEnv }> {
  const env = new NodeEnv(p), scale = width / p.settings.width
  await env.loadImages()
  await Promise.all(p.layers.map(async l => {
    if (l.type !== 'video' || !isLive(p, l, t)) return
    const a = videoAsset(p, l)
    if (!a) return
    env.setFrame(l.id, await grab(p, a, (t - l.start + l.trim) * l.speed))
  }))
  const canvas = createCanvas(Math.round(width), Math.round(p.settings.height * scale))
  renderAt(canvas.getContext('2d') as unknown as CanvasRenderingContext2D, env, p, t, scale)
  return { canvas, env }
}

/** Decodes one video layer in step with the export. */
export class VideoReader {
  #child: ChildProcess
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
  constructor(p: Project, l: LayerOf<'video'>, firstFrameAt: number) {
    const a = videoAsset(p, l)!
    this.width = a.width; this.height = a.height; this.#size = a.width * a.height * 4
    this.#canvas = createCanvas(a.width, a.height)
    const from = Math.max(0, (firstFrameAt - l.start + l.trim) * l.speed)
    this.#still = () => grab(p, a, from)
    this.#child = spawn(FFMPEG, ['-v', 'error', '-nostdin', '-ss', from.toFixed(4), '-i', assetPath(p, a.file), '-an',
      '-vf', `setpts=(PTS-STARTPTS)/${l.speed},fps=${p.settings.fps}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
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
    this.#child.stdout!.resume()
    return this.#last = pixels(all.subarray(0, this.#size), this.width, this.height, this.#canvas)
  }
  close() { stop(this.#child) }
}
export const canRead = (p: Project, l: LayerOf<'video'>) => videoAsset(p, l) !== null
