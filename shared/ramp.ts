/** Which second of a file a video layer shows. Speeds may change along the way, so this is worked out exactly instead of added up frame by frame. */
import type { LayerOf } from './schema.ts'

type Timed = Pick<LayerOf<'video'>, 'speed' | 'ramp' | 'freeze'>
/** The speed at a moment of the layer's own content. */
export function speedAt(l: Timed, t: number): number {
  if (l.freeze !== null) return 0
  const r = l.ramp
  if (!r.length) return l.speed
  const i = r.findIndex(x => x.at > t)
  if (i === 0) return r[0].speed
  if (i < 0) return r.at(-1)!.speed
  const a = r[i - 1], b = r[i], q = (t - a.at) / (b.at - a.at)
  return a.speed + (b.speed - a.speed) * q * q * (3 - 2 * q)
}
/** Seconds into the file at a moment of the layer's own content. */
export function fileAt(l: Timed, t: number): number {
  if (l.freeze !== null) return l.freeze
  const r = l.ramp
  if (!r.length || t <= 0) return t * (r[0]?.speed ?? l.speed)
  let sum = Math.min(t, r[0].at) * r[0].speed
  for (let i = 0; i < r.length && t > r[i].at; i++) {
    const a = r[i], b = r[i + 1], long = b ? b.at - a.at : Infinity, d = Math.min(t, b?.at ?? Infinity) - a.at
    if (!b) { sum += d * a.speed; break }
    const q = long ? d / long : 1
    sum += d * a.speed + (b.speed - a.speed) * long * (q ** 3 - q ** 4 / 2)
  }
  return sum
}
/** The other way round. */
export function contentAt(l: Timed, file: number): number {
  if (l.freeze !== null) return 0
  if (!l.ramp.length) return file / l.speed
  let lo = 0, hi = Math.max(1, file * 10 + 1)
  for (let i = 0; i < 48; i++) { const mid = (lo + hi) / 2; if (fileAt(l, mid) < file) lo = mid; else hi = mid }
  return (lo + hi) / 2
}
export type Stretch = { from: number; to: number; file: number; speed: number }
/** A part of the layer's content as pieces that each keep one speed. */
export function stretches(l: Timed, from: number, to: number, step = 0.5): Stretch[] {
  if (l.freeze !== null || to <= from) return []
  if (!l.ramp.length) return [{ from, to, file: from * l.speed, speed: l.speed }]
  const cuts = new Set([from, to])
  l.ramp.forEach((a, i) => { const b = l.ramp[i + 1]; cuts.add(a.at); if (b && Math.abs(a.speed - b.speed) > 0.001) { const n = Math.min(40, Math.ceil((b.at - a.at) / step)); for (let k = 1; k < n; k++) cuts.add(a.at + (b.at - a.at) * k / n) } })
  const list = [...cuts].filter(t => t >= from && t <= to).sort((a, b) => a - b)
  return list.slice(1).flatMap((b, i) => { const a = list[i]; return b - a < 0.001 ? [] : [{ from: a, to: b, file: fileAt(l, a), speed: (fileAt(l, b) - fileAt(l, a)) / (b - a) }] })
}
