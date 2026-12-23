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
/** Keeps only the moments needed to stay within `off` of the original at every point in time, and at most `most`. */
export function thin(s: Sample[], off: number, most = 200): Sample[] {
  if (s.length < 3) return s
  for (let limit = off; ; limit *= 1.6) {
    const keep = new Uint8Array(s.length), todo = [[0, s.length - 1]]
    keep[0] = keep[s.length - 1] = 1
    let n = 2
    while (todo.length) {
      const [i, j] = todo.pop()!, a = s[i], b = s[j], span = b[0] - a[0] || 1e-9
      let worst = limit, at = -1
      for (let k = i + 1; k < j; k++) { const q = (s[k][0] - a[0]) / span, d = Math.hypot(...s[k].slice(1).map((v, c) => v - a[c + 1] - (b[c + 1] - a[c + 1]) * q)); if (d > worst) { worst = d; at = k } }
      if (at > 0) { keep[at] = 1; n++; todo.push([i, at], [at, j]) }
    }
    if (n <= most) return s.filter((_, i) => keep[i])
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
  let a = 0
  for (const [t, x, y, down] of log.mouse.sort((p, q) => p[0] - q[0])) {
    while (a < log.areas.length - 1 && log.areas[a + 1].t <= t) a++
    const s = when(t), f = log.areas[a]
    if (s === null || !f?.w || !f.h) continue
    out.push([s, box.x + (clamp((x - f.x) / f.w) - 0.5) * box.w, box.y + (clamp((y - f.y) / f.h) - 0.5) * box.h, down])
  }
  return out
}
type Move = LayerOf<'cursor'>['moves'][number]
/** Pointer moves from a recording. "Clean" glides between the places where the hand stopped or pressed; "exact" follows the hand. */
export function pointer(s: Sample[], style: 'clean' | 'exact'): { start: [number, number]; moves: Move[]; clicks: Sample[] } {
  if (!s.length) return { start: [0, 0], moves: [], clicks: [] }
  const presses = s.filter((p, i) => p[3] && !(s[i - 1]?.[3])), moves: Move[] = []
  const add = (at: number, end: number, p: Sample, click: boolean, straight: boolean) => moves.push({ at: r3(Math.max(0, at)), duration: r3(Math.max(0.02, end - Math.max(0, at))), x: r2(p[1]), y: r2(p[2]), action: click ? 'click' : 'move', target: '', straight })
  const follow = (part: Sample[], most: number) => { const k = thin(steady(part.map(p => p.slice(0, 3))), 1.5, most); for (let i = 1; i < k.length; i++) add(k[i - 1][0], k[i][0], k[i], false, true) }
  const room = Math.max(60, 480 - presses.length)
  if (style === 'exact') {
    follow(s, room)
    // A press is its own very short step, so it lands exactly where and when it happened.
    for (const p of presses) add(p[0] - 0.02, p[0], p, true, true)
  } else {
    // Places worth stopping at: presses, releases after a drag, and anywhere the hand rested.
    const stops: { from: number; to: number; p: Sample; click: boolean; held: boolean }[] = [{ from: s[0][0], to: s[0][0], p: s[0], click: false, held: false }]
    let i = 0
    while (i < s.length) {
      const p = s[i]
      if (p[3] && !(s[i - 1]?.[3])) {
        let j = i; while (j < s.length - 1 && s[j + 1][3]) j++
        const end = s[Math.min(s.length - 1, j + 1)], far = s.slice(i, j + 1).some(q => Math.hypot(q[1] - p[1], q[2] - p[2]) > 12)
        stops.push({ from: p[0], to: p[0], p, click: true, held: false })
        if (far) stops.push({ from: end[0], to: end[0], p: end, click: false, held: true })
        i = j + 1; continue
      }
      let j = i; while (j < s.length - 1 && !s[j + 1][3] && Math.hypot(s[j + 1][1] - p[1], s[j + 1][2] - p[2]) < 5) j++
      const until = s[j + 1]?.[0] ?? s[j][0]
      if (until - p[0] > 0.14) { stops.push({ from: p[0], to: until, p, click: false, held: false }); i = j + 1 } else i++
    }
    if (Math.hypot(s.at(-1)![1] - stops.at(-1)!.p[1], s.at(-1)![2] - stops.at(-1)!.p[2]) > 5) stops.push({ from: s.at(-1)![0], to: s.at(-1)![0], p: s.at(-1)!, click: false, held: false })
    for (let k = 1; k < stops.length; k++) {
      const a = stops[k - 1], b = stops[k], near = Math.hypot(b.p[1] - a.p[1], b.p[2] - a.p[2]) < 3
      if (near && !b.click) continue
      // Even a slow wander arrives in good time, so nothing seems to drift.
      add(near ? b.from - 0.05 : b.held ? a.to : Math.max(a.to, b.from - 1.1), b.from, b.p, b.click, b.held)
    }
  }
  const sorted = moves.sort((a, b) => a.at - b.at)
  return { start: [r2(s[0][1]), r2(s[0][2])], moves: sorted.length > 500 ? [...sorted.filter(m => m.action === 'click'), ...sorted.filter(m => m.action !== 'click')].slice(0, 500).sort((a, b) => a.at - b.at) : sorted, clicks: presses }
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
