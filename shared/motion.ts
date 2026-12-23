import { trackOf } from './tracks.ts'
import { contentAt, fileAt } from './ramp.ts'
import type { CameraMove, Ease, Layer, LayerOf, Project } from './schema.ts'

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
export const lerp = (a: number, b: number, p: number) => a + (b - a) * p

/** A real spring settling over the time it is given. The kind reads "spring:stiffness:damping". */
function sprung(kind: string, p: number) {
  const [, k, d] = kind.split(':').map(Number), w = Math.sqrt(k || 180), z = Math.min(0.999, (d || 14) / (2 * w)), t = p * 7 / (z * w), wd = w * Math.sqrt(1 - z * z)
  const at = (t: number) => 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + z * w / wd * Math.sin(wd * t))
  return at(t) + (1 - at(7 / (z * w))) * p
}
export function easing(kind: Ease, p: number): number {
  if (p <= 0) return 0
  if (p >= 1) return 1
  switch (kind) {
    default: return sprung(kind, p)
    case 'style':
    case 'linear': return p
    case 'in': return p * p * p
    case 'out': return 1 - (1 - p) ** 3
    case 'inOut': return p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2
    case 'spring': return 1 - Math.exp(-7 * p) * Math.cos(9 * p)
    case 'back': return 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2
  }
}

/** Repeatable noise in -1..1, so every render of a frame is the same. */
export function noise(seed: number, n: number): number {
  let h = Math.imul(seed | 0, 374761393) ^ Math.imul(Math.floor(n) | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1
}
export function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h | 0
}

type Step = { at: number; duration: number; to: number; ease: Ease }
/** Walks "at this time, move to this value" steps. A step that interrupts another starts from wherever it had got to. */
export function valueAt(initial: number, steps: Step[], t: number): number {
  let from = initial, prev: Step | null = null
  const read = (s: Step, at: number) => s.duration <= 0 ? (at >= s.at ? s.to : from) : lerp(from, s.to, easing(s.ease, (at - s.at) / s.duration))
  for (const s of steps) {
    if (s.at > t) break
    if (prev) from = read(prev, s.at)
    prev = s
  }
  return prev ? read(prev, t) : initial
}

export type CameraState = { x: number; y: number; zoom: number; /** Degrees. Orbit and tilt only show on layers with is3D. */ orbit: number; tilt: number; roll: number }
export function cameraAt(p: Project, t: number): CameraState {
  const { width, height, seed } = p.settings
  const steps = (k: 'x' | 'y' | 'zoom') => p.camera.map((m: CameraMove) => ({ at: m.at, duration: m.duration, ease: m.ease, to: k === 'zoom' ? Math.log(m.zoom) : m[k] }))
  // Filming by hand needs a little room around the edges.
  const zoom = Math.exp(valueAt(0, steps('zoom'), t)) * (1 + p.settings.handheld * 0.03)
  let x = valueAt(width / 2, steps('x'), t), y = valueAt(height / 2, steps('y'), t)
  for (const m of p.camera) {
    const q = (t - m.at) / (m.duration || 0.5)
    if (m.shake > 0 && q >= 0 && q < 1) {
      const a = 22 * m.shake * (1 - q) ** 2 / zoom
      x += a * smooth(seed, t * 24); y += a * smooth(seed + 7, t * 24)
    }
  }
  const h = p.settings.handheld
  // Two speeds together: the slow sway of a body and the small tremble of a hand.
  if (h) { const a = 9 * h / zoom; x += a * (smooth(seed + 11, t * 0.9) + 0.35 * smooth(seed + 12, t * 4.2)); y += a * (smooth(seed + 13, t * 1.1) + 0.35 * smooth(seed + 14, t * 4.7)) }
  const turn = (k: 'orbit' | 'tilt' | 'roll') => p.camera.some(m => m[k]) ? valueAt(0, p.camera.map(m => ({ at: m.at, duration: m.duration, ease: m.ease, to: m[k] })), t) : 0
  return { x, y, zoom, orbit: turn('orbit'), tilt: turn('tilt'), roll: turn('roll') + (h ? 0.22 * h * smooth(seed + 15, t * 0.8) : 0) }
}
export function smooth(seed: number, v: number) {
  const i = Math.floor(v), f = v - i
  return lerp(noise(seed, i), noise(seed, i + 1), f * f * (3 - 2 * f))
}

export type Pose = {
  x: number; y: number; scaleX: number; scaleY: number; rotation: number; skew: number; opacity: number
  w: number; h: number; scroll: number; glitch: number; flash: number
  z: number; rotateX: number; rotateY: number; focusX: number; focusY: number; blur: number
  /** Seconds into the layer's own content. */
  time: number
}

export type Leg = { at: number; duration: number; x: number; y: number; click: boolean; straight: boolean; even?: boolean }
type Actions = { drags: Map<string, { x: Step[]; y: Step[] }>; closes: Map<string, number>; legs: Map<string, Leg[]> }
const cache = new WeakMap<Project, Actions>()

/**
 * Even moves that follow straight on from each other are one recorded path, so they are played as a single curve
 * through all their points instead of changing direction at each. A move on its own still goes at an even speed.
 */
export function alongPath(from: { x: number; y: number }, legs: Leg[], t: number): { x: number; y: number } | null {
  let i = legs.length - 1
  while (i >= 0 && legs[i].at > t) i--
  const m = legs[i], end = (l: Leg) => l.at + l.duration
  if (!m?.even || t >= end(m)) return null
  const joined = (k: number) => k > 0 && k < legs.length && !!legs[k].even && Math.abs(end(legs[k - 1]) - legs[k].at) < 0.002
  if (i > 0 && !joined(i)) return null
  const point = (k: number) => k < 0 ? from : legs[k], before = joined(i) && legs[i - 1].even ? legs[i - 1] : null, after = joined(i + 1) ? legs[i + 1] : null
  if (!before && !after) return null
  const q = (t - m.at) / m.duration, h = m.duration, one = (c: 'x' | 'y') => {
    const a = point(i - 1)[c], b = m[c], d = (b - a) / h
    // At a shared point the speed is the average of both sides, and nothing where the pointer rests, so it never swings past a stop.
    const slope = (d0: number, h0: number, d1: number, h1: number) => d0 && d1 ? (d0 * h1 + d1 * h0) / (h0 + h1) : 0
    const s0 = before ? slope((a - point(i - 2)[c]) / before.duration, before.duration, d, h) : d, s1 = after ? slope(d, h, (after[c] - b) / after.duration, after.duration) : d
    return a + (b - a) * q * q * (3 - 2 * q) + h * q * (1 - q) * (s0 * (1 - q) - s1 * q)
  }
  return { x: one('x'), y: one('y') }
}

/** Works out what the mouse does to the windows. Handled in time order, since one drag changes where the next begins. */
export function actionsOf(p: Project): Actions {
  const known = cache.get(p)
  if (known) return known
  const a: Actions = { drags: new Map(), closes: new Map(), legs: new Map() }
  cache.set(p, a)
  const jobs = p.layers.filter((l): l is LayerOf<'cursor'> => l.type === 'cursor' && !l.hidden && !trackOf(p, l)?.hidden)
    .flatMap(l => l.moves.map(m => ({ l, m, at: l.start - l.trim + m.at }))).sort((x, y) => x.at - y.at)
  for (const { l, m, at } of jobs) {
    const legs = a.legs.get(l.id) ?? []
    a.legs.set(l.id, legs)
    const target = m.target ? p.layers.find(x => x.id === m.target) : undefined
    const prev = legs.at(-1), free = prev ? prev.at + prev.duration : l.start - l.trim
    if (!target || m.action === 'move') { legs.push({ at, duration: m.duration, x: m.x, y: m.y, click: m.action === 'click', straight: m.straight, even: m.straight }); continue }
    if (m.action === 'click') { const o = poseAt(p, target, at + m.duration); legs.push({ at, duration: m.duration, x: o.x, y: o.y, click: true, straight: false }); continue }
    const lead = Math.max(0, Math.min(0.6, at - free))
    if (m.action === 'close') {
      const end = at + m.duration, o = poseAt(p, target, end), mac = p.settings.desktop.style === 'mac'
      const top = target.type === 'text' || target.type === 'notification' ? 0 : -o.h / 2 + 24
      legs.push({ at, duration: m.duration, x: o.x + (mac ? -o.w / 2 + 28 : o.w / 2 - 29) * o.scaleX, y: o.y + top * o.scaleY, click: true, straight: false })
      if (!a.closes.has(target.id)) a.closes.set(target.id, end + 0.1)
      continue
    }
    const o = poseAt(p, target, at), gx = -o.w * 0.12 * o.scaleX, gy = (-o.h / 2 + 24) * o.scaleY
    legs.push({ at: at - lead, duration: lead, x: o.x + gx, y: o.y + gy, click: false, straight: false })
    legs.push({ at, duration: m.duration, x: m.x + gx, y: m.y + gy, click: false, straight: true })
    const d = a.drags.get(target.id) ?? { x: [], y: [] }
    a.drags.set(target.id, d)
    // Measured from where the window would be without any dragging, so two jobs at once still end at the same place.
    const dx = valueAt(0, d.x, at), dy = valueAt(0, d.y, at)
    d.x.push({ at, duration: m.duration, to: dx + m.x - o.x, ease: 'inOut' })
    d.y.push({ at, duration: m.duration, to: dy + m.y - o.y, ease: 'inOut' })
  }
  return a
}

/** How far the mouse has carried a layer by a moment. */
export function draggedBy(p: Project, id: string, t: number) {
  const d = actionsOf(p).drags.get(id)
  return { x: d ? valueAt(0, d.x, t) : 0, y: d ? valueAt(0, d.y, t) : 0 }
}
/** When a layer leaves the screen, which is sooner if the mouse closes it. */
export function endOf(p: Project, l: Layer): number {
  const closed = actionsOf(p).closes.get(l.id)
  return Math.min(l.start + l.duration, closed === undefined ? Infinity : closed + (l.exit.preset === 'none' ? 0.18 : l.exit.duration))
}
export const isLive = (p: Project, l: Layer, t: number) => !l.hidden && !trackOf(p, l)?.hidden && t >= l.start && t < endOf(p, l)

/** Where something seen in a video is at a second of its file: x and y 0 to 1 across the picture, and its size. */
export function trackedAt(points: [number, number, number, number][], file: number) {
  let lo = 0, hi = points.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (points[mid][0] <= file) lo = mid + 1; else hi = mid }
  const a = points[Math.max(0, lo - 1)], b = points[Math.min(points.length - 1, lo)]
  if (!a) return null
  const q = b[0] > a[0] ? clamp((file - a[0]) / (b[0] - a[0])) : 0
  return { x: lerp(a[1], b[1], q), y: lerp(a[2], b[2], q), size: lerp(a[3], b[3], q) }
}
/** The place on the stage of a point of a video's picture. */
export function onVideo(l: LayerOf<'video'>, o: Pose, asset: { width?: number; height?: number } | undefined, x: number, y: number) {
  const bar = l.look === 'window' ? 48 : 0, h = o.h - bar, W = asset?.width ?? 16, H = asset?.height ?? 9, k = (l.fit === 'cover' ? Math.max : Math.min)(o.w / W, h / H), dw = W * k, dh = H * k
  const px = ((o.w - dw) * (l.fit === 'cover' ? o.focusX : 0.5) + x * dw - o.w / 2) * o.scaleX, py = ((h - dh) * (l.fit === 'cover' ? o.focusY : 0.5) + y * dh + bar - o.h / 2) * o.scaleY, a = o.rotation * Math.PI / 180
  return { x: o.x + px * Math.cos(a) - py * Math.sin(a), y: o.y + px * Math.sin(a) + py * Math.cos(a), k: k * o.scaleX }
}
/** The other way round: which point of the picture, 0 to 1, is at a place on the stage. */
export function fromStage(l: LayerOf<'video'>, o: Pose, asset: { width?: number; height?: number } | undefined, X: number, Y: number) {
  const c = onVideo(l, o, asset, 0, 0), i = onVideo(l, o, asset, 1, 0), j = onVideo(l, o, asset, 0, 1), a = i.x - c.x, b = j.x - c.x, d = i.y - c.y, e = j.y - c.y, det = a * e - b * d || 1e-9
  return { x: ((X - c.x) * e - (Y - c.y) * b) / det, y: ((Y - c.y) * a - (X - c.x) * d) / det }
}
/** How far the thing a layer is pinned to has gone since the moment the layer was placed. */
function pinnedBy(p: Project, l: Layer, t: number) {
  const pin = l.pin!, on = p.layers.find(x => x.id === pin.id)
  if (!on || on.type !== 'video' || on.id === l.id || on.pin) return null
  // A video that has been cut goes on in its other pieces.
  const now = t >= on.start && t < on.start + on.duration ? on : p.layers.find((x): x is LayerOf<'video'> => x.type === 'video' && x.assetId === on.assetId && !x.pin && t >= x.start && t < x.start + x.duration) ?? on
  const asset = p.assets.find(a => a.id === on.assetId), end = Math.max(now.start, Math.min(t, now.start + now.duration)), here = trackedAt(pin.points, fileAt(now, end - now.start + now.trim)), then = trackedAt(pin.points, pin.at)
  if (!here || !then) return null
  // The moment it was placed is found on the timeline again, in case the video itself has moved or changed since.
  const placed = clamp(on.start + contentAt(on, pin.at) - on.trim, on.start, on.start + on.duration), a = onVideo(now, poseAt(p, now, end), asset, here.x, here.y), b = onVideo(on, poseAt(p, on, placed), asset, then.x, then.y)
  return { x: a.x - b.x, y: a.y - b.y, k: pin.size && then.size ? here.size * a.k / (then.size * b.k) : 1 }
}

export function poseAt(p: Project, l: Layer, t: number): Pose {
  const rel = t - l.start, time = rel + l.trim
  const steps = (prop: string) => l.animations.filter(a => a.prop === prop).sort((a, b) => a.at - b.at)
  const v = (prop: string, initial: number) => valueAt(initial, steps(prop), time)
  const any = l as Partial<Record<'w' | 'h' | 'scroll' | 'focusX' | 'focusY', number>>
  const s = v('scale', l.scale)
  const o: Pose = {
    x: v('x', l.x), y: v('y', l.y), scaleX: s, scaleY: s, rotation: v('rotation', l.rotation), skew: 0,
    opacity: v('opacity', l.opacity), w: v('w', any.w ?? 0), h: v('h', any.h ?? 0), scroll: v('scroll', any.scroll ?? 0),
    glitch: 0, flash: 0, time, z: v('z', l.z), rotateX: v('rotateX', l.rotateX), rotateY: v('rotateY', l.rotateY),
    focusX: v('focusX', any.focusX ?? 0.5), focusY: v('focusY', any.focusY ?? 0.5), blur: Math.max(0, v('blur', l.blur)),
  }
  const seed = p.settings.seed ^ hash(l.id), actions = actionsOf(p), drag = actions.drags.get(l.id), end = endOf(p, l)
  if (l.pin) {
    const by = pinnedBy(p, l, t)
    if (by) { o.x += by.x; o.y += by.y; o.scaleX *= by.k; o.scaleY *= by.k }
  }
  if (drag) { o.x += valueAt(0, drag.x, t); o.y += valueAt(0, drag.y, t) }
  if (l.enter.preset !== 'none') travel(o, l.enter.preset, clamp(rel / l.enter.duration), 1, p.settings.width, seed, t)
  if (l.exit.preset !== 'none') travel(o, l.exit.preset, clamp((end - t) / l.exit.duration), -1, p.settings.width, seed, t)
  else if (actions.closes.has(l.id) && end < l.start + l.duration) travel(o, 'pop', clamp((end - t) / 0.18), -1, p.settings.width, seed, t)

  for (const e of l.effects) {
    const q = (time - e.at) / e.duration
    if (q < 0 || q >= 1) continue
    const fade = 1 - q, k = e.strength
    switch (e.preset) {
      case 'pulse': { const f = 1 + 0.08 * k * Math.sin(q * Math.PI); o.scaleX *= f; o.scaleY *= f; break }
      case 'shake': o.x += 18 * k * fade * smooth(seed, t * 26); o.y += 12 * k * fade * smooth(seed + 3, t * 26); break
      case 'bounce': o.y -= 46 * k * Math.abs(Math.sin(q * Math.PI * 2)) * fade; break
      case 'wiggle': o.rotation += 5 * k * fade * Math.sin(q * Math.PI * 6); break
      case 'glitch': o.glitch = Math.max(o.glitch, k * fade); break
      case 'flash': o.flash = Math.max(o.flash, clamp(k * 0.8) * fade); break
    }
  }
  o.opacity = clamp(o.opacity)
  return o
}

function travel(o: Pose, preset: Layer['enter']['preset'], p: number, dir: 1 | -1, stageW: number, seed: number, t: number) {
  if (p >= 1) return
  const out = easing('out', p), left = 1 - out, spring = dir === 1 ? easing('spring', p) : easing('inOut', p)
  const fade = clamp(p * 2.5)
  const zoom = (f: number) => { o.scaleX *= f; o.scaleY *= f }
  switch (preset) {
    case 'fade': o.opacity *= easing('inOut', p); break
    case 'pop': zoom(Math.max(0, lerp(0.55, 1, spring))); o.opacity *= clamp(p * 4); break
    case 'rise': o.y += 90 * left * dir; o.opacity *= fade; break
    case 'drop': o.y -= 90 * left * dir; o.opacity *= fade; break
    case 'slide-left': o.x += stageW * left * dir; break
    case 'slide-right': o.x -= stageW * left * dir; break
    case 'zoom': zoom(lerp(1.7, 1, out)); o.opacity *= fade; break
    case 'whip': { const k = 2 ** (-9 * p) - 2 ** -9; o.x += stageW * 1.3 * k * dir; o.skew = -0.5 * k * dir; break }
    case 'spin': o.rotation -= 28 * (1 - spring) * dir; zoom(Math.max(0, lerp(0.7, 1, spring))); o.opacity *= fade; break
    case 'glitch': o.glitch = Math.max(o.glitch, 1.4 * (1 - p)); if (noise(seed, t * 24) > lerp(0.1, 1, p)) o.opacity *= 0.15; break
    case 'unfold': o.scaleY *= Math.max(0.001, dir === 1 ? easing('back', p) : out); break
  }
}

/** How many characters a person would have typed by now, with an uneven but repeatable rhythm. */
export function typed(text: string, t: number, speed: number, seed: number): number {
  const n = text.length
  if (t <= 0 || !n) return 0
  const total = n / speed
  if (t >= total) return n
  const cost = (i: number) => (text[i] === ' ' ? 1.3 : 1) + 0.55 * noise(seed, i)
  let sum = 0
  for (let i = 0; i < n; i++) sum += cost(i)
  let budget = t / total * sum
  // An emoji is two characters long, and half of one can't be drawn.
  for (let i = 0; i < n; i++) if ((budget -= cost(i)) < 0) return /[\uD800-\uDBFF]/.test(text[i - 1] ?? '') ? i - 1 : i
  return n
}
