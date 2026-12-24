import { useSyncExternalStore } from 'react'
import type { LayerOf, Project } from '../../shared/schema.ts'
import type { Env, Flat, Picture, PluginJob } from '../../shared/render.ts'
import { endOf, isLive, type Pose } from '../../shared/motion.ts'
import { duckAt, duckPoints, speech, spokenFiles, type Span } from '../../shared/duck.ts'
import { parseCube, type Fx, type Lut } from '../../shared/fx.ts'
import { fileAt, speedAt } from '../../shared/ramp.ts'
import { silent, trackOf } from '../../shared/tracks.ts'
import { fxDraw } from './fx.ts'
import type { Scenes } from './scenes.ts'
import { PluginArt } from './plugin/sandbox.ts'
import { current, notify, plugins, post, subscribe } from './client.ts'

export const mediaUrl = (file: string) => `/media/${encodeURIComponent(file)}`

/** The clock. The playhead lives outside React so playback doesn't re-render the interface 60 times a second. */
class Player {
  time = 0; playing = false
  /** 1 is normal. Below 0 plays backward. */
  speed = 1
  /** Set while something is being recorded in step with the video, when the speed can't change. */
  steady = false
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
  #voices = new Map<string, Span[]>()
  #asked = new Set<string>()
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
      const sound = !this.#project || p.audio !== this.#project.audio || p.layers !== this.#project.layers && p.audio.some(c => c.duck) || p.tracks !== this.#project.tracks || p.id !== this.#project.id
      if (this.#project && p.id !== this.#project.id) {
        this.pause(); this.time = 0
        // Sounds take a lot of memory, and those of another video aren't needed anymore.
        this.#buffers.clear(); this.#loading.clear(); this.#voices.clear(); this.#asked.clear()
      }
      this.#project = p
      if (this.time > p.settings.duration) this.seek(p.settings.duration)
      this.#listen(p)
      if (sound) { for (const c of p.audio) { void this.load(p, c.assetId); if (c.clean) void this.load(p, c.assetId, c.clean) } if (this.playing) this.#restart() }
      this.emit()
    })
  }
  buffer(assetId: string) { return this.#buffers.get(assetId) ?? null }
  /** `clean` asks for a copy with the background noise taken out, which the server makes once. */
  load(p: Project, assetId: string, clean = 0) {
    const key = assetId + (clean ? ` ${clean}` : '')
    const a = p.assets.find(a => a.id === assetId)
    if (!a) return Promise.resolve(null)
    let job = this.#loading.get(key)
    if (!job) {
      job = fetch(clean || a.kind === 'video' ? `/sound/${encodeURIComponent(a.id)}${clean ? `?clean=${clean}` : ''}` : mediaUrl(a.file)).then(r => r.arrayBuffer()).then(b => new OfflineAudioContext(2, 1, 48000).decodeAudioData(b))
        .then(b => { if (this.#loading.get(key) !== job) return b; this.#buffers.set(key, b); if (this.playing) this.#restart(); this.emit(); return b }).catch(() => { if (this.#loading.get(key) === job) this.#loading.delete(key); return null })
      this.#loading.set(key, job)
    }
    return job
  }
  /** Finds out when someone speaks, so music can be lowered there. */
  #listen(p: Project) {
    for (const id of spokenFiles(p)) {
      if (this.#asked.has(id)) continue
      this.#asked.add(id)
      void fetch(`/voice/${encodeURIComponent(id)}`).then(r => r.ok ? r.json() : Promise.reject()).then((v: Span[]) => { this.#voices.set(id, v); if (this.playing) this.#restart() }, () => { this.#asked.delete(id) })
    }
  }
  #stopSound() { for (const s of this.#sources) { try { s.stop() } catch { /* not started */ } s.disconnect() } this.#sources = [] }
  #restart() {
    this.#stopSound()
    const ctx = this.audio, p = current()!.project, now = ctx.currentTime + 0.04
    this.#anchor = { at: this.time, clock: now }
    // Backward or very fast there is nothing worth hearing.
    if (this.muted || this.speed < 0 || this.speed > 2) return
    const rate = this.speed, spans = p.audio.some(c => c.duck) ? speech(p, id => this.#voices.get(id)) : []
    for (const c of p.audio) {
      if (silent(p, c)) continue
      const b = (c.clean ? this.#buffers.get(`${c.assetId} ${c.clean}`) : null) ?? this.#buffers.get(c.assetId), into = Math.max(0, this.time - c.start), left = c.duration - into
      if (!b || left <= 0 || c.offset + into >= b.duration) continue
      const src = ctx.createBufferSource(), gain = ctx.createGain(), begin = now + Math.max(0, c.start - this.time) / rate
      const level = (x: number) => c.volume * Math.min(1, c.fadeIn ? x / c.fadeIn : 1, c.fadeOut ? (c.duration - x) / c.fadeOut : 1)
      gain.gain.setValueAtTime(Math.max(0, level(into)), begin)
      for (const x of [c.fadeIn, c.duration - c.fadeOut, c.duration].filter(x => x > into).sort((a, b) => a - b)) gain.gain.linearRampToValueAtTime(Math.max(0, level(x)), begin + (x - into) / rate)
      const low = duckPoints(c, spans), duck = ctx.createGain()
      duck.gain.setValueAtTime(duckAt(low, into), begin)
      for (const x of low) if (x.t > into && x.t < c.duration + 1) duck.gain.linearRampToValueAtTime(x.g, begin + (x.t - into) / rate)
      src.buffer = b; src.playbackRate.value = rate; 
      let out: AudioNode = src
      for (const [type, frequency, by] of [['lowshelf', 120, c.low], ['peaking', 1000, c.mid], ['highshelf', 6000, c.high]] as const) if (by) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.Q.value = 1; f.gain.value = by; out.connect(f); out = f }
      out.connect(gain).connect(duck).connect(this.#speaker); src.start(begin, c.offset + into, left); this.#sources.push(src)
    }
  }
  /** L plays forward and J backward. Pressing the same one again doubles the speed. */
  shuttle(way: 1 | -1) { if (this.steady) return; this.play(this.playing && Math.sign(this.speed) === way ? way * Math.min(8, Math.abs(this.speed) * 2) : way) }
  play(speed = 1) {
    if (!current() || (this.playing && speed === this.speed)) return
    if (this.playing) { this.speed = speed; if (this.#asleep) this.#asleep = { at: this.time, wall: performance.now(), clock: this.audio.currentTime }; this.#restart(); this.emit(); return }
    if (speed > 0 && this.time >= this.length - 0.02) this.time = 0
    if (speed < 0 && this.time <= 0) return
    this.playing = true; this.speed = speed
    void this.audio.resume().then(() => { if (this.playing) this.#restart() })
    this.#anchor = { at: this.time, clock: this.audio.currentTime }
    // The sound hardware can take a second or more to wake up. Until its clock moves, an ordinary one keeps the picture going.
    this.#asleep = { at: this.time, wall: performance.now(), clock: this.audio.currentTime }
    const tick = () => {
      if (!this.playing) return
      const asleep = this.#asleep
      if (asleep && this.audio.currentTime > asleep.clock) { this.#asleep = null; if (performance.now() - asleep.wall > 120) this.#restart() }
      const gone = this.#asleep && asleep ? (performance.now() - asleep.wall) / 1000 : Math.max(0, this.audio.currentTime - this.#anchor.clock), next = (this.#asleep && asleep ? asleep.at : this.#anchor.at) + gone * this.speed
      this.time = this.speed > 0 ? Math.max(this.time, next) : Math.max(0, Math.min(this.time, next))
      if (this.speed < 0 && this.time <= 0) this.pause()
      if (this.time >= this.length) { this.time = this.length; this.pause() }
      this.emit(); this.#raf = requestAnimationFrame(tick)
    }
    this.emit(); this.#raf = requestAnimationFrame(tick)
  }
  pause() { if (!this.playing) return; this.playing = false; this.speed = 1; this.steady = false; cancelAnimationFrame(this.#raf); this.#stopSound(); this.emit() }
  toggle() { this.playing ? this.pause() : this.play() }
  seek(t: number) { this.time = Math.min(Math.max(0, t), this.length); if (this.#asleep) this.#asleep = { ...this.#asleep, at: this.time, wall: performance.now() }; if (this.playing) this.#restart(); this.emit() }
  step(frames: number) { const f = current()?.project.settings.fps ?? 60; this.pause(); this.seek((Math.round(this.time * f) + frames) / f) }
  mute() { this.muted = !this.muted; if (!this.muted && !this.volume) { this.volume = 1; localStorage.setItem('volume', '1'); if (this.#out) this.#out.gain.value = 1 } if (this.playing) this.#restart(); this.emit() }
}
export const player = new Player()
export const usePlaying = () => useSyncExternalStore(player.on, () => player.playing)
export const useSpeed = () => useSyncExternalStore(player.on, () => player.speed)
export const useVolume = () => useSyncExternalStore(player.on, () => player.muted ? 0 : player.volume)
export const useMuted = () => useSyncExternalStore(player.on, () => player.muted)

/** Pictures can only use fonts that their own window has loaded. */
export async function loadFonts(w: Window = window) {
  const Face = (w as typeof window).FontFace
  const names = ['CL Sans Regular', 'CL Sans Semibold', 'CL Sans Heavy', 'CL Mono Regular', 'CL Mono Heavy', 'CL Serif Regular', 'CL Poster Regular']
  await Promise.all(names.map(async n => { w.document.fonts.add(await new Face(n, `url("/font/${encodeURIComponent(n)}")`).load()) }))
}

/** Supplies pictures and video frames to the shared renderer inside the browser. */
export class WebEnv implements Env {
  project: Project
  #redraw: () => void
  #art: PluginArt
  #images = new Map<string, HTMLImageElement>()
  #videos = new Map<string, HTMLVideoElement>()
  #scratch = new Map<string, CanvasRenderingContext2D>()
  constructor(project: Project, redraw: () => void) {
    this.project = project; this.#redraw = () => { this.#art.loaded++; redraw() }
    this.#art = new PluginArt({ list: plugins, redraw, ask: async () => null, report: (p, problem, off) => void post('/api/plugins/problem', { id: p.id, problem, off }).catch(() => {}) })
  }
  plugin(job: PluginJob, input?: CanvasRenderingContext2D) { return this.#art.draw(job, input, id => this.picture(id)) }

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
    if (!c || c.isContextLost() || c.canvas.width !== w || c.canvas.height !== h) { const el = document.createElement('canvas'); el.width = w; el.height = h; this.#scratch.set(slot, c = el.getContext('2d')!) }
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h)
    return c
  }
  #luts = new Map<string, Lut | null>()
  lut(id: string) {
    const a = this.project.assets.find(a => a.id === id && a.kind === 'lut')
    if (!a) return null
    if (!this.#luts.has(id)) { this.#luts.set(id, null); void fetch(mediaUrl(a.file)).then(r => r.text()).then(t => { this.#luts.set(id, parseCube(t)); this.#redraw() }).catch(() => {}) }
    return this.#luts.get(id) ?? null
  }
  fx(src: CanvasRenderingContext2D, fx: Fx) { return fxDraw(src, fx) }
  #scenes: Scenes | null | undefined
  /** The 3D engine is large, so it is only fetched once a video has a 3D scene in it. */
  stage(l: LayerOf<'stage'>, o: Pose, turn: { orbit: number; tilt: number }, w: number, h: number, flat: (id: string) => Flat | null) {
    if (this.#scenes === undefined) { this.#scenes = null; void import('./scenes.ts').then(m => { this.#scenes = new m.Scenes(id => mediaUrl(this.project.assets.find(a => a.id === id)?.file ?? ''), this.#redraw); this.#redraw() }, () => { this.#scenes = undefined }) }
    return this.#scenes?.draw(l, o, turn, w, h, flat, id => this.picture(id)) ?? null
  }
  #tidied: unknown[] = []
  /** Lets go of everything that belongs to layers, files and plugins that are gone. */
  #tidy(p: Project) {
    const list = plugins(); if (this.#tidied[0] === p && this.#tidied[1] === list) return
    if ((this.#tidied[0] as Project | undefined)?.id !== p.id) this.#scratch.clear()
    this.#tidied = [p, list]
    const ids = new Set(p.layers.map(l => l.id)), files = new Set(p.assets.map(a => a.file)), assets = new Set(p.assets.map(a => a.id))
    this.#art.tidy(ids); this.#scenes?.tidy(ids)
    for (const f of this.#images.keys()) if (!files.has(f)) this.#images.delete(f)
    for (const id of this.#luts.keys()) if (!assets.has(id)) this.#luts.delete(id)
  }
  /** Keeps each video element near the playhead: free-running while playing, exact when paused. */
  sync(t: number, playing: boolean, muted: boolean, volume = 1, speed = 1) {
    const p = this.project, live = new Set<string>()
    this.#tidy(p)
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
      const want = Math.min(Math.max(0, fileAt(l, Math.max(t, l.start) - l.start + l.trim)), (a.duration ?? 1e9) - 0.03), on = isLive(p, l, t)
      const own = speedAt(l, Math.max(t, l.start) - l.start + l.trim), rate = own * Math.max(0.1, speed)
      v.playbackRate = Math.min(16, Math.max(0.1, rate)); v.preservesPitch = speed === 1; v.volume = Math.min(1, l.volume * volume); v.muted = muted || silent(p, l) || speed > 2
      const atEnd = want >= (a.duration ?? 1e9) - 0.05
      // A video can't run backward, so it is moved there picture by picture.
      if (playing && speed > 0 && on && !atEnd && own > 0) {
        if (Math.abs(v.currentTime - want) > 0.18 * Math.max(1, rate)) v.currentTime = want
        if (v.paused) v.play().catch(() => {})
      } else { if (!v.paused) v.pause(); if (!v.seeking && Math.abs(v.currentTime - want) > 0.008) v.currentTime = want }
    }
    for (const [id, v] of this.#videos) if (!live.has(id)) { v.pause(); v.removeAttribute('src'); v.load(); this.#videos.delete(id) }
  }
}

let asking = false
let recorder: { stop(): Promise<{ file: File; at: number } | null> } | null = null
/** Records the microphone while the video plays, then hands back the file and where it began. */
export async function startVoice() {
  if (recorder || asking) return
  asking = true
  let stream: MediaStream
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }) }
  catch { notify('The microphone is blocked. Allow it for this page in your browser, then try again.', true); return }
  finally { asking = false }
  let rec: MediaRecorder, at = 0
  try { rec = new MediaRecorder(stream); rec.start() } catch { stream.getTracks().forEach(t => t.stop()); notify('The microphone could not be recorded. Try another one.', true); return }
  const parts: Blob[] = []
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data) }
  recorder = { stop: () => new Promise(done => {
    const finish = () => { stream.getTracks().forEach(t => t.stop()); recorder = null; const ext = rec.mimeType.includes('mp4') ? 'm4a' : 'webm'; done(parts.length ? { file: new File(parts, `Voiceover.${ext}`), at } : null) }
    // It stops by itself if the microphone is unplugged.
    if (rec.state === 'inactive') finish(); else { rec.onstop = finish; rec.stop() }
    player.pause()
  }) }
  // At the end of the video, playing starts over, so the place is only known now.
  player.play(); at = player.time; player.steady = true
  return true
}
export const recordingVoice = () => !!recorder
export const stopVoice = () => recorder?.stop() ?? Promise.resolve(null)
