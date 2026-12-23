import { useSyncExternalStore } from 'react'
import type { LayerOf, Project } from '../../shared/schema.ts'
import type { Env, Picture } from '../../shared/render.ts'
import { endOf, isLive } from '../../shared/motion.ts'
import { silent, trackOf } from '../../shared/tracks.ts'
import { current, notify, subscribe } from './client.ts'

export const mediaUrl = (file: string) => `/media/${encodeURIComponent(file)}`

/** The clock. The playhead lives outside React so playback doesn't re-render the interface 60 times a second. */
class Player {
  time = 0; playing = false
  /** How loud the preview is here. It never changes the video or its export. */
  volume = (() => { const v = Number(localStorage.getItem('volume') ?? 1); return v >= 0 && v <= 1 ? v : 1 })()
  muted = this.volume === 0
  #out: GainNode | null = null
  #subs = new Set<() => void>()
  #anchor = { at: 0, clock: 0 }
  #ctx: AudioContext | null = null
  #sources: AudioBufferSourceNode[] = []
  #buffers = new Map<string, AudioBuffer>()
  #loading = new Map<string, Promise<AudioBuffer | null>>()
  #project: Project | null = null
  #raf = 0
  #asleep: { at: number; wall: number; clock: number } | null = null

  on = (f: () => void) => { this.#subs.add(f); return () => { this.#subs.delete(f) } }
  emit() { this.#subs.forEach(f => f()) }
  get audio() { return this.#ctx ??= new AudioContext({ sampleRate: 48000 }) }
  get #speaker() { if (!this.#out) { this.#out = this.audio.createGain(); this.#out.gain.value = this.volume; this.#out.connect(this.audio.destination) } return this.#out }
  setVolume(v: number) {
    this.volume = Math.min(1, Math.max(0, v)); localStorage.setItem('volume', String(this.volume))
    if (this.#out) this.#out.gain.setTargetAtTime(this.volume, this.audio.currentTime, 0.015)
    if (this.muted !== (this.volume === 0)) this.mute(); else this.emit()
  }
  get length() { return current()?.project.settings.duration ?? 0 }

  constructor() {
    subscribe(() => {
      const p = current()?.project
      if (!p || p === this.#project) return
      const sound = !this.#project || p.audio !== this.#project.audio || p.tracks !== this.#project.tracks || p.id !== this.#project.id
      if (this.#project && p.id !== this.#project.id) { this.pause(); this.time = 0 }
      this.#project = p
      if (this.time > p.settings.duration) this.seek(p.settings.duration)
      if (sound) { for (const c of p.audio) void this.load(p, c.assetId); if (this.playing) this.#restart() }
      this.emit()
    })
  }
  buffer(assetId: string) { return this.#buffers.get(assetId) ?? null }
  load(p: Project, assetId: string) {
    const a = p.assets.find(a => a.id === assetId)
    if (!a) return Promise.resolve(null)
    let job = this.#loading.get(assetId)
    if (!job) {
      job = fetch(a.kind === 'video' ? `/sound/${encodeURIComponent(a.id)}` : mediaUrl(a.file)).then(r => r.arrayBuffer()).then(b => new OfflineAudioContext(2, 1, 48000).decodeAudioData(b))
        .then(b => { this.#buffers.set(assetId, b); if (this.playing) this.#restart(); this.emit(); return b }).catch(() => { this.#loading.delete(assetId); return null })
      this.#loading.set(assetId, job)
    }
    return job
  }
  #stopSound() { for (const s of this.#sources) { try { s.stop() } catch { /* not started */ } s.disconnect() } this.#sources = [] }
  #restart() {
    this.#stopSound()
    const ctx = this.audio, p = current()!.project, now = ctx.currentTime + 0.04
    this.#anchor = { at: this.time, clock: now }
    if (this.muted) return
    for (const c of p.audio) {
      if (silent(p, c)) continue
      const b = this.#buffers.get(c.assetId), into = Math.max(0, this.time - c.start), left = c.duration - into
      if (!b || left <= 0 || c.offset + into >= b.duration) continue
      const src = ctx.createBufferSource(), gain = ctx.createGain(), begin = now + Math.max(0, c.start - this.time)
      const level = (x: number) => c.volume * Math.min(1, c.fadeIn ? x / c.fadeIn : 1, c.fadeOut ? (c.duration - x) / c.fadeOut : 1)
      gain.gain.setValueAtTime(Math.max(0, level(into)), begin)
      for (const x of [c.fadeIn, c.duration - c.fadeOut, c.duration].filter(x => x > into).sort((a, b) => a - b)) gain.gain.linearRampToValueAtTime(Math.max(0, level(x)), begin + x - into)
      src.buffer = b; src.connect(gain).connect(this.#speaker); src.start(begin, c.offset + into, left); this.#sources.push(src)
    }
  }
  play() {
    if (this.playing || !current()) return
    if (this.time >= this.length - 0.02) this.time = 0
    this.playing = true
    void this.audio.resume().then(() => { if (this.playing) this.#restart() })
    this.#anchor = { at: this.time, clock: this.audio.currentTime }
    // The sound hardware can take a second or more to wake up. Until its clock moves, an ordinary one keeps the picture going.
    this.#asleep = { at: this.time, wall: performance.now(), clock: this.audio.currentTime }
    const tick = () => {
      if (!this.playing) return
      const asleep = this.#asleep
      if (asleep && this.audio.currentTime > asleep.clock) { this.#asleep = null; if (performance.now() - asleep.wall > 120) this.#restart() }
      if (this.#asleep && asleep) this.time = Math.max(this.time, asleep.at + (performance.now() - asleep.wall) / 1000)
      else this.time = Math.max(this.time, this.#anchor.at + Math.max(0, this.audio.currentTime - this.#anchor.clock))
      if (this.time >= this.length) { this.time = this.length; this.pause() }
      this.emit(); this.#raf = requestAnimationFrame(tick)
    }
    this.emit(); this.#raf = requestAnimationFrame(tick)
  }
  pause() { if (!this.playing) return; this.playing = false; cancelAnimationFrame(this.#raf); this.#stopSound(); this.emit() }
  toggle() { this.playing ? this.pause() : this.play() }
  seek(t: number) { this.time = Math.min(Math.max(0, t), this.length); if (this.#asleep) this.#asleep = { ...this.#asleep, at: this.time, wall: performance.now() }; if (this.playing) this.#restart(); this.emit() }
  step(frames: number) { const f = current()?.project.settings.fps ?? 60; this.pause(); this.seek((Math.round(this.time * f) + frames) / f) }
  mute() { this.muted = !this.muted; if (!this.muted && !this.volume) { this.volume = 1; localStorage.setItem('volume', '1'); if (this.#out) this.#out.gain.value = 1 } if (this.playing) this.#restart(); this.emit() }
}
export const player = new Player()
export const usePlaying = () => useSyncExternalStore(player.on, () => player.playing)
export const useVolume = () => useSyncExternalStore(player.on, () => player.muted ? 0 : player.volume)
export const useMuted = () => useSyncExternalStore(player.on, () => player.muted)

export async function loadFonts() {
  const names = ['CL Sans Regular', 'CL Sans Semibold', 'CL Sans Heavy', 'CL Mono Regular', 'CL Mono Heavy', 'CL Serif Regular', 'CL Poster Regular']
  await Promise.all(names.map(async n => { document.fonts.add(await new FontFace(n, `url("/font/${encodeURIComponent(n)}")`).load()) }))
}

/** Supplies pictures and video frames to the shared renderer inside the browser. */
export class WebEnv implements Env {
  project: Project
  #redraw: () => void
  #images = new Map<string, HTMLImageElement>()
  #videos = new Map<string, HTMLVideoElement>()
  #scratch = new Map<string, CanvasRenderingContext2D>()
  constructor(project: Project, redraw: () => void) { this.project = project; this.#redraw = redraw }

  picture(id: string): Picture | null {
    const a = this.project.assets.find(a => a.id === id)
    if (!a) return null
    let im = this.#images.get(a.file)
    if (!im) { im = new Image(); im.onload = this.#redraw; im.src = mediaUrl(a.file); this.#images.set(a.file, im) }
    return im.complete && im.naturalWidth ? { source: im, width: im.naturalWidth, height: im.naturalHeight } : null
  }
  frame(l: LayerOf<'video'>): Picture | null {
    const v = this.#videos.get(l.id)
    return v && v.readyState >= 2 ? { source: v, width: v.videoWidth, height: v.videoHeight } : null
  }
  scratch(slot: string, w: number, h: number) {
    let c = this.#scratch.get(slot)
    if (!c || c.canvas.width !== w || c.canvas.height !== h) { const el = document.createElement('canvas'); el.width = w; el.height = h; this.#scratch.set(slot, c = el.getContext('2d')!) }
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h)
    return c
  }
  /** Keeps each video element near the playhead: free-running while playing, exact when paused. */
  sync(t: number, playing: boolean, muted: boolean, volume = 1) {
    const p = this.project, live = new Set<string>()
    for (const l of p.layers) {
      if (l.type !== 'video' || l.hidden || trackOf(p, l)?.hidden || t < l.start - 1.5 || t >= endOf(p, l)) continue
      const a = p.assets.find(a => a.id === l.assetId)
      if (!a) continue
      live.add(l.id)
      let v = this.#videos.get(l.id)
      if (!v || v.dataset.file !== a.file) {
        v?.pause(); v = document.createElement('video'); v.dataset.file = a.file; v.preload = 'auto'; v.playsInline = true; v.src = mediaUrl(a.file)
        v.onseeked = v.onloadeddata = this.#redraw; this.#videos.set(l.id, v)
      }
      const want = Math.min(Math.max(0, (Math.max(t, l.start) - l.start + l.trim) * l.speed), (a.duration ?? 1e9) - 0.03), on = isLive(p, l, t)
      v.playbackRate = Math.min(16, Math.max(0.1, l.speed)); v.volume = Math.min(1, l.volume * volume); v.muted = muted || silent(p, l)
      const atEnd = want >= (a.duration ?? 1e9) - 0.05
      if (playing && on && !atEnd) {
        if (Math.abs(v.currentTime - want) > 0.18 * Math.max(1, l.speed)) v.currentTime = want
        if (v.paused) v.play().catch(() => {})
      } else { if (!v.paused) v.pause(); if (!v.seeking && Math.abs(v.currentTime - want) > 0.008) v.currentTime = want }
    }
    for (const [id, v] of this.#videos) if (!live.has(id)) { v.pause(); v.removeAttribute('src'); v.load(); this.#videos.delete(id) }
  }
}

let recorder: { stop(): Promise<{ file: File; at: number } | null> } | null = null
/** Records the microphone while the video plays, then hands back the file and where it began. */
export async function startVoice() {
  if (recorder) return
  let stream: MediaStream
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }) }
  catch { notify('The microphone is blocked. Allow it for this page in your browser, then try again.', true); return }
  const rec = new MediaRecorder(stream), parts: Blob[] = [], at = player.time
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data) }
  recorder = { stop: () => new Promise(done => {
    const finish = () => { stream.getTracks().forEach(t => t.stop()); recorder = null; const ext = rec.mimeType.includes('mp4') ? 'm4a' : 'webm'; done(parts.length ? { file: new File(parts, `Voiceover.${ext}`), at } : null) }
    // It stops by itself if the microphone is unplugged.
    if (rec.state === 'inactive') finish(); else { rec.onstop = finish; rec.stop() }
    player.pause()
  }) }
  rec.start(); player.play()
  return true
}
export const stopVoice = () => recorder?.stop() ?? Promise.resolve(null)
