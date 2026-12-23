/** Turns something a person did with the mouse into edits: a performed motion, or the pointer in a screen recording. */
import type { Edit } from './edits.ts'
import { clamp, valueAt } from './motion.ts'
import type { Layer, LayerOf, Project } from './schema.ts'

/** A moment and its values, such as [seconds, x, y]. */
export type Sample = number[]
const r2 = (n: number) => Math.round(n * 100) / 100, r3 = (n: number) => Math.round(n * 1000) / 1000

/** Takes the tremble out of a hand without delaying it. The first and last positions stay exact. */
export function steady(s: Sample[], span = 0.05): Sample[] {
  if (s.length < 3) return s
  let a = 0, b = 0
  return s.map((p, i) => {
    const reach = Math.min(span, p[0] - s[0][0], s.at(-1)![0] - p[0])
    while (s[a][0] < p[0] - reach) a++
    while (b < s.length - 1 && s[b + 1][0] <= p[0] + reach) b++
    if (i === 0 || i === s.length - 1) return p
    // A straight line fitted through the neighbours, nearer ones counting more, so uneven timing adds no wobble of its own.
    let w = 0, tw = 0, tt = 0
    const near: [Sample, number, number][] = []
    for (let j = a; j <= b; j++) { const d = s[j][0] - p[0], k = 1 - Math.abs(d) / (reach + 1e-6); if (k > 0) { near.push([s[j], d, k]); w += k; tw += k * d; tt += k * d * d } }
    const det = w * tt - tw * tw
    if (near.length < 3 || det < 1e-12) return p
    return [p[0], ...p.slice(1).map((_, c) => { let v = 0, tv = 0; for (const [q, d, k] of near) { v += k * q[c + 1]; tv += k * d * q[c + 1] } return (v * tt - tv * tw) / det })]
  })
}
/** Keeps only the moments needed to stay within `off` of the original at every point in time, and at most `most`. Those in `must` always stay. */
export function thin(s: Sample[], off: number, most = 200, must: number[] = []): Sample[] {
  if (s.length < 3) return s
  for (let limit = off; ; limit *= 1.6) {
    const keep = new Uint8Array(s.length), ends = [...new Set([0, ...must, s.length - 1])].sort((a, b) => a - b), todo = ends.slice(1).map((e, i) => [ends[i], e])
    for (const e of ends) keep[e] = 1
    let n = ends.length
    while (todo.length) {
      const [i, j] = todo.pop()!, a = s[i], b = s[j], span = b[0] - a[0] || 1e-9
      let worst = limit, at = -1
      for (let k = i + 1; k < j; k++) { const q = (s[k][0] - a[0]) / span, d = Math.hypot(...s[k].slice(1).map((v, c) => v - a[c + 1] - (b[c + 1] - a[c + 1]) * q)); if (d > worst) { worst = d; at = k } }
      if (at > 0) { keep[at] = 1; n++; todo.push([i, at], [at, j]) }
    }
    if (n <= Math.max(most, ends.length)) return s.filter((_, i) => keep[i])
  }
}

export type Perform = 'move' | 'size' | 'spin'
export const PROPS: Record<Perform, ('x' | 'y' | 'scale' | 'rotation')[]> = { move: ['x', 'y'], size: ['scale'], spin: ['rotation'] }
/** What the layer itself is set to at a moment, before entrances, effects or the mouse carry it. */
export function setAt(l: Layer, prop: 'x' | 'y' | 'scale' | 'rotation', t: number) {
  return valueAt(l[prop], l.animations.filter(a => a.prop === prop).sort((a, b) => a.at - b.at), t - l.start + l.trim)
}
/** The edit that makes a layer repeat a performance. Samples are in timeline seconds. */
export function performed(l: Layer, how: Perform, samples: Sample[]): Edit[] {
  const props = PROPS[how], shift = l.trim - l.start, from = samples[0][0] + shift, to = samples.at(-1)![0] + shift
  const keys = thin(steady(samples, how === 'move' ? 0.05 : 0.08), how === 'move' ? 1.2 : how === 'size' ? 0.004 : 0.3).map(s => [r3(s[0] + shift), ...s.slice(1)])
  if (l.type === 'cursor') return [{ op: 'update_layer', id: l.id, patch: { moves: [...l.moves.filter(m => m.at < from || m.at > to), ...keys.slice(1).map((k, i) => ({ at: keys[i][0], duration: r3(k[0] - keys[i][0]), x: r2(k[1]), y: r2(k[2]), action: 'move', target: '', straight: true }))].sort((a, b) => a.at - b.at).slice(0, 500) } }]
  const fine = how === 'size' ? r3 : r2, kept = l.animations.filter(a => !props.includes(a.prop as 'x') || a.at < from || a.at > to)
  const added = props.flatMap((prop, c) => keys.map((k, i) => ({ prop, at: i ? keys[i - 1][0] : k[0], duration: i ? r3(k[0] - keys[i - 1][0]) : 0, to: fine(k[c + 1]), ease: 'linear' as const })))
  return [{ op: 'update_layer', id: l.id, patch: { animations: [...kept, ...added].slice(-500) } }]
}

export type Box = { x: number; y: number; w: number; h: number }
export type Log = { mouse: [number, number, number, number][]; areas: (Box & { t: number })[] }
/** Puts the pointer onto the recorded picture. `when` turns a clock time into seconds of the recording, or null while it was paused. */
export function onPicture(log: Log, box: Box, when: (t: number) => number | null): Sample[] {
  const out: Sample[] = []
  let a = 0, before: Sample | null = null
  for (const [t, x, y, down] of log.mouse.sort((p, q) => p[0] - q[0])) {
    while (a < log.areas.length - 1 && log.areas[a + 1].t <= t) a++
    const s = when(t), f = log.areas[a]
    if (!f?.w || !f.h) continue
    const p = [s ?? 0, box.x + (clamp((x - f.x) / f.w) - 0.5) * box.w, box.y + (clamp((y - f.y) / f.h) - 0.5) * box.h, down]
    if (s !== null) out.push(p); else if (!out.length) before = [0, p[1], p[2], 0]
  }
  // Where the mouse was waiting when the recording began, which is all there is if it never moved.
  return before && !(out[0]?.[0] <= 0) ? [before, ...out] : out
}
type Move = LayerOf<'cursor'>['moves'][number]
const STEP = 1 / 60
/** The hand's position at an even rate. The mouse is only heard from when it moves, so a gap means it was resting. */
function evenly(s: Sample[]): Sample[] {
  const out: Sample[] = [], from = s[0][0], n = Math.max(1, Math.ceil((s.at(-1)![0] - from) / STEP))
  for (let k = 0, i = 0; k <= n; k++) {
    const t = Math.min(from + k * STEP, s.at(-1)![0])
    while (i < s.length - 1 && s[i + 1][0] <= t) i++
    const a = s[i], b = s[i + 1], q = b && b[0] - a[0] < 0.05 ? (t - a[0]) / (b[0] - a[0] || 1) : 0
    out.push([t, a[1] + (b ? (b[1] - a[1]) * q : 0), a[2] + (b ? (b[2] - a[2]) * q : 0), a[3] ?? 0])
  }
  return out
}
/** Holds still wherever the hand only trembled. */
function settle(s: Sample[], reach: number): Sample[] {
  const out = s.slice()
  for (let i = 0; i < s.length;) {
    let j = i; while (j < s.length - 1 && Math.hypot(s[j + 1][1] - s[i][1], s[j + 1][2] - s[i][2]) < reach) j++
    if (s[j][0] - s[i][0] < 0.2) { i++; continue }
    let x = 0, y = 0; for (let k = i; k <= j; k++) { x += s[k][1]; y += s[k][2] }
    for (let k = i; k <= j; k++) out[k] = [s[k][0], x / (j - i + 1), y / (j - i + 1), s[k][3]]
    i = j + 1
  }
  return out
}
/** Averages each moment with those around it, as far on both sides, so the result never lags behind. */
function soften(s: Sample[], spread: number): Sample[] {
  const n = Math.ceil(spread * 3 / STEP), k = Array.from({ length: n + 1 }, (_, i) => Math.exp(-0.5 * (i * STEP / spread) ** 2)), sum = k[0] + 2 * k.slice(1).reduce((a, b) => a + b, 0), last = s.length - 1
  return s.map((p, i) => { let x = 0, y = 0; for (let d = -n; d <= n; d++) { const q = s[Math.min(last, Math.max(0, i + d))], w = k[Math.abs(d)]; x += q[1] * w; y += q[2] * w } return [p[0], x / sum, y / sum, p[3]] })
}
const ease = (q: number) => q <= 0 ? 0 : q >= 1 ? 1 : q * q * q * (q * (q * 6 - 15) + 10)
/** Seconds of movement that are blended together: a lot while travelling, little while dragging, since the picture shows what is being dragged. */
const SOFT = 0.16, HELD = 0.06
/** Seconds over which the path eases onto a press. */
const NEAR = 0.6

/** Pointer moves from a recording. "Clean" is the hand's path made fluid; "exact" only loses its tremble. Both land on every press. */
export function pointer(raw: Sample[], style: 'clean' | 'exact'): { start: [number, number]; moves: Move[]; clicks: Sample[] } {
  if (!raw.length) return { start: [0, 0], moves: [], clicks: [] }
  const presses = raw.filter((p, i) => p[3] && !raw[i - 1]?.[3]), lifts = raw.filter((p, i) => !p[3] && raw[i - 1]?.[3])
  const s = evenly(raw), index = (t: number) => Math.min(s.length - 1, Math.max(0, Math.round((t - s[0][0]) / STEP)))
  const dragged = (p: Sample, until: number) => s.slice(index(p[0]), index(until) + 1).some(q => Math.hypot(q[1] - p[1], q[2] - p[2]) > 12)
  let path = soften(s, 0.02)
  if (style === 'clean') {
    const calm = settle(s, 6), far = soften(calm, SOFT), close = soften(s, HELD), held = new Float64Array(s.length)
    for (const p of presses) { const up = lifts.find(l => l[0] >= p[0])?.[0] ?? s.at(-1)![0], a = index(p[0]), b = index(up); if (dragged(p, up)) for (let i = 0; i < s.length; i++) { const d = i < a ? a - i : i > b ? i - b : 0; held[i] = Math.max(held[i], 1 - ease(d * STEP / 0.3)) } }
    path = far.map((p, i) => [p[0], p[1] + (close[i][1] - p[1]) * held[i], p[2] + (close[i][2] - p[2]) * held[i], p[3]])
  }
  // Blending pulls the path off the exact spots that were pressed, so it is eased back onto each one.
  const spots = presses.flatMap((p, n) => {
    const up = lifts.find(l => l[0] > p[0] && l[0] <= (presses[n + 1]?.[0] ?? Infinity))
    // A plain click holds still until the button is up. A drag ends where it was let go.
    return up ? [p, dragged(p, up[0]) ? up : [up[0], p[1], p[2], 0]] : [p]
  })
  const pins = spots.map(p => ({ i: index(p[0]), p })).filter((q, n, all) => q.i !== all[n - 1]?.i), base = path
  path = base.map(p => p.slice(0, 3))
  pins.forEach(({ i, p }, n) => {
    const dx = p[1] - base[i][1], dy = p[2] - base[i][2], side = (o?: { i: number }) => Math.min((style === 'clean' ? NEAR : 0.2) / STEP, o ? Math.abs(o.i - i) : Infinity), l = side(pins[n - 1]), r = side(pins[n + 1])
    for (let k = Math.max(0, Math.ceil(i - l)); k <= Math.min(s.length - 1, i + r); k++) { const w = 1 - ease(Math.abs(k - i) / ((k < i ? l : r) || 1)); path[k][1] += dx * w; path[k][2] += dy * w }
  })
  const clicks = new Set(presses.map(p => index(p[0])).map(i => path[i][0]))
  const keys = thin(path, style === 'clean' ? 2 : 1.5, 480, pins.map(p => p.i)), moves: Move[] = []
  const add = (at: number, end: number, p: Sample, click: boolean) => moves.push({ at: r3(at), duration: r3(r3(end) - r3(at)), x: r2(p[1]), y: r2(p[2]), action: click ? 'click' : 'move', target: '', straight: true })
  // A press in the very first instant has no journey to end.
  if (clicks.has(keys[0][0])) add(keys[0][0], keys[0][0] + 0.02, keys[0], true)
  for (let i = 1; i < keys.length; i++) add(moves.length && i === 1 ? keys[0][0] + 0.02 : keys[i - 1][0], Math.max(keys[i][0], keys[i - 1][0] + 0.021), keys[i], clicks.has(keys[i][0]))
  return { start: [r2(path[0][1]), r2(path[0][2])], moves: moves.length > 500 ? [...moves.filter(m => m.action === 'click'), ...moves.filter(m => m.action !== 'click')].slice(0, 500).sort((a, b) => a.at - b.at) : moves, clicks: presses }
}

/** The middle of a camera view, kept where the view stays on the stage. */
export function within(p: Project, x: number, y: number, zoom: number) {
  const { width: W, height: H } = p.settings, hw = W / 2 / zoom, hh = H / 2 / zoom
  return { x: r2(zoom <= 1 ? W / 2 : clamp(x, hw, W - hw)), y: r2(zoom <= 1 ? H / 2 : clamp(y, hh, H - hh)), zoom: r2(zoom) }
}
/** Camera moves that lean in for each burst of clicks and back out when nothing is happening. */
export function followClicks(p: Project, clicks: Sample[], start: number, zoom = 1.6): Edit[] {
  const groups: Sample[][] = [], out: Edit[] = []
  for (const c of clicks) { const g = groups.at(-1); if (g && c[0] - g.at(-1)![0] < 2.5 && Math.hypot(c[1] - g[0][1], c[2] - g[0][2]) < p.settings.width / zoom * 0.35) g.push(c); else groups.push([c]) }
  groups.forEach((g, i) => {
    const mid = (k: number) => g.reduce((n, c) => n + c[k], 0) / g.length, next = groups[i + 1]?.[0][0] ?? Infinity, last = g.at(-1)![0]
    out.push({ op: 'add_camera', move: { at: r3(Math.max(0, start + g[0][0] - 0.9)), duration: 0.8, ease: 'inOut', ...within(p, mid(1), mid(2), zoom) } })
    if (next - last > 3.5) out.push({ op: 'add_camera', move: { at: r3(start + last + 1.4), duration: 0.9, ease: 'inOut', x: p.settings.width / 2, y: p.settings.height / 2, zoom: 1 } })
  })
  return out
}
