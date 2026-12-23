import type { LayerOf, Project } from '../../shared/schema.ts'
import type { FromWindow, Shoot, ToWindow } from '../../shared/film.ts'
import { isLive } from '../../shared/motion.ts'
import type { Pose } from '../../shared/motion.ts'
import { renderAt, type Env, type Flat, type Picture, type PluginJob, usesPlugins } from '../../shared/render.ts'
import { parseCube, type Fx, type Lut } from '../../shared/fx.ts'
import { fxDraw } from './fx.ts'
import { graphics } from './gpu.ts'
import { PluginArt } from './plugin/sandbox.ts'
import type { Plugin } from '../../shared/plugins.ts'
import type { Scenes } from './scenes.ts'
import { loadFonts } from './player.ts'

/** Reads one layer's frames, in order, as the server decodes them. */
class Reel {
  #body: Promise<ReadableStreamDefaultReader<Uint8Array>>
  #left: Uint8Array | null = null
  #stop = new AbortController()
  #size: { width: number; height: number }
  #buffer: Uint8Array<ArrayBuffer>
  #ended = false
  last: VideoFrame | null = null
  constructor(url: string, size: { width: number; height: number }) {
    this.#size = size; this.#buffer = new Uint8Array(size.width * size.height * 1.5)
    this.#body = fetch(url, { signal: this.#stop.signal }).then(r => { if (!r.ok || !r.body) throw new Error('The footage could not be read.'); return r.body.getReader() })
    this.#body.catch(() => {})
  }
  /** The next frame. Once the file runs out, the last one stays. */
  async next() {
    if (this.#ended) return this.last
    const body = await this.#body, into = this.#buffer
    let have = 0
    while (have < into.length) {
      let piece = this.#left; this.#left = null
      if (!piece) { const r = await body.read(); if (r.done) { this.#ended = true; return this.last } piece = r.value }
      const take = Math.min(piece.length, into.length - have)
      into.set(take === piece.length ? piece : piece.subarray(0, take), have); have += take
      if (take < piece.length) this.#left = piece.subarray(take)
    }
    this.last?.close()
    return this.last = new VideoFrame(into, { format: 'NV12', codedWidth: this.#size.width, codedHeight: this.#size.height, timestamp: 0, colorSpace: { matrix: 'bt709', primaries: 'bt709', transfer: 'iec61966-2-1', fullRange: false } })
  }
  close() { this.#stop.abort(); this.last?.close(); this.last = null }
}

const canvas = (w: number, h: number) => { const c = new OffscreenCanvas(w, h); return { c, x: c.getContext('2d') as unknown as CanvasRenderingContext2D } }
class FilmEnv implements Env {
  #plugins: Plugin[] = []
  art = new PluginArt({ list: () => this.#plugins, redraw: () => {}, ask: async () => null, exact: true })
  plugin(job: PluginJob, input?: CanvasRenderingContext2D) { return this.art.draw(job, input, id => this.picture(id)) }
  images = new Map<string, Picture>()
  frames = new Map<string, Picture>()
  #scratch = new Map<string, ReturnType<typeof canvas>>()
  picture(id: string) { return this.images.get(id) ?? null }
  frame(l: LayerOf<'video'>) { return this.frames.get(l.id) ?? null }
  scratch(slot: string, w: number, h: number) {
    let s = this.#scratch.get(slot)
    if (!s || s.c.width !== w || s.c.height !== h) this.#scratch.set(slot, s = canvas(w, h))
    s.x.setTransform(1, 0, 0, 1, 0, 0); s.x.clearRect(0, 0, w, h)
    return s.x
  }
  #luts = new Map<string, Lut>()
  #scenes: Scenes | null = null
  lut(id: string) { return this.#luts.get(id) ?? null }
  fx(src: CanvasRenderingContext2D, fx: Fx) { return fxDraw(src, fx) }
  stage(l: LayerOf<'stage'>, o: Pose, turn: { orbit: number; tilt: number }, w: number, h: number, flat: (id: string) => Flat | null) { return this.#scenes?.draw(l, o, turn, w, h, flat, id => this.picture(id)) ?? null }
  async load(p: Project, url: (id: string) => string, file: (id: string) => string) {
    if (p.layers.some(l => l.type === 'stage' && !l.hidden)) {
      const { Scenes } = await import('./scenes.ts')
      this.#scenes = new Scenes(a => file(a), () => {}); await this.#scenes.ready(p)
    }
    if (usesPlugins(p)) this.#plugins = await (await fetch('/api/plugins')).json()
    await Promise.all(p.assets.filter(a => a.kind === 'lut').map(async a => { try { this.#luts.set(a.id, parseCube(await (await fetch(file(a.id))).text())) } catch { /* drawn without it */ } }))
    await Promise.all(p.assets.filter(a => a.kind === 'image').map(async a => {
      try { const im = await createImageBitmap(await (await fetch(url(a.id))).blob()); this.images.set(a.id, { source: im, width: im.width, height: im.height }) } catch { /* the layer shows "Image not found" */ }
    }))
  }
}

/** The graphics card's own encoder, if it can make this video. Text on a screen needs more room than filmed footage. */
async function encoderFor(s: Shoot): Promise<VideoEncoderConfig | null> {
  const fps = s.project.settings.fps, load = Math.ceil(s.W / 16) * Math.ceil(s.H / 16) * fps, level = load <= 245760 ? '28' : load <= 522240 ? '2a' : load <= 983040 ? '33' : '34'
  const config: VideoEncoderConfig = { codec: `avc1.6400${level}`, width: s.W, height: s.H, framerate: fps, bitrate: Math.round(Math.min(160e6, Math.max(6e6, s.W * s.H * fps * 0.16))), bitrateMode: 'variable', latencyMode: 'quality', hardwareAcceleration: 'prefer-hardware', avc: { format: 'annexb' } }
  // Which of these a card accepts depends on its maker and driver.
  for (const more of [{}, { bitrateMode: 'constant' }, { latencyMode: 'realtime' }, { latencyMode: 'realtime', bitrateMode: 'constant' }] as Partial<VideoEncoderConfig>[]) {
    const c = { ...config, ...more }
    if (await VideoEncoder.isConfigSupported(c).then(r => r.supported, () => false)) return c
  }
  return null
}

/** Draws a whole export in this window and hands the frames to the server. */
export async function film(id: string) {
  const ws = new WebSocket(`ws://${location.host}/film?id=${id}`), say = (m: FromWindow) => ws.send(JSON.stringify(m))
  let taken = -1, wake: (() => void) | null = null, broken: Error | null = null
  const change = () => new Promise<void>(ok => { wake = ok }), stir = () => { wake?.(); wake = null }
  const shoot = await new Promise<Shoot>((ok, no) => {
    ws.onclose = () => { broken ??= new Error('closed'); stir(); no(broken) }
    ws.onmessage = e => { const m = JSON.parse(e.data as string) as ToWindow; if ('shoot' in m) ok(m.shoot); else { taken = m.taken; stir() } }
  })
  const reels = new Map<string, Reel>()
  let made: FilmEnv | null = null
  try {
    const { project: p, W, H, scale, from, total, transparent } = shoot, { fps } = p.settings, env = made = new FilmEnv(), url = (kind: string, q: string) => `/film/${kind}?id=${id}&${q}`
    await Promise.all([loadFonts(), env.load(p, a => url('image', `asset=${encodeURIComponent(a)}`), a => url('file', `asset=${encodeURIComponent(a)}`))])
    const config = shoot.encode ? await encoderFor(shoot) : null, { c, x } = canvas(W, H)
    let sent = 0
    const encoder = config && new VideoEncoder({ output: chunk => { const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d); ws.send(d); sent++; stir() }, error: e => { broken ??= e; stir() } })
    if (encoder && config) encoder.configure(config)
    const card = graphics()
    say({ begin: encoder ? 'h264' : 'rgba', card: card.real ? card.name : '' })
    while (taken < 0 && !broken) await change()
    const videos = p.layers.filter((l): l is LayerOf<'video'> => l.type === 'video' && l.id in shoot.videos)
    for (let i = 0; i < total && !broken; i++) {
      const t = shoot.times?.[i] ?? from + i / fps
      await Promise.all(videos.map(async l => {
        let r = reels.get(l.id)
        if (r && shoot.times) { r.close(); reels.delete(l.id); env.frames.delete(l.id); r = undefined }
        if (isLive(p, l, t)) {
          if (!r) reels.set(l.id, r = new Reel(url('frames', `layer=${encodeURIComponent(l.id)}&t=${t}`), shoot.videos[l.id]))
          const f = await r.next()
          if (f) env.frames.set(l.id, { source: f, ...shoot.videos[l.id] }); else env.frames.delete(l.id)
        } else if (r) { r.close(); reels.delete(l.id); env.frames.delete(l.id) }
      }))
      env.art.loaded++; renderAt(x, env, p, t, scale, transparent)
      // Plugins hand in their pictures a moment later. The frame is drawn again until every one of them is the right one.
      for (let again = 0; env.art.busy && again < 40 && !broken; again++) { await env.art.settled(); renderAt(x, env, p, t, scale, transparent) }
      if (env.art.problem && !shoot.times) { say({ error: env.art.problem.message, plugin: true }); throw env.art.problem }
      if (encoder) {
        const f = new VideoFrame(c, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps), alpha: 'discard' })
        encoder.encode(f, { keyFrame: i % Math.round(fps * 2) === 0 }); f.close()
        while (i + 1 - sent > 8 && !broken) await change()
      } else { ws.send(x.getImageData(0, 0, W, H).data as Uint8ClampedArray<ArrayBuffer>); sent++ }
      while (sent - taken > (encoder ? 60 : 3) && !broken) await change()
    }
    if (broken) throw broken
    await encoder?.flush()
    if (broken) throw broken
    say({ end: true })
  } catch (e) { if (ws.readyState === 1) say({ error: String((e as Error)?.message ?? e) }) }
  finally { made?.art.close(); for (const r of reels.values()) r.close() }
}
