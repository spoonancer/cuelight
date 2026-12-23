/** Lowering music while someone speaks. The preview and the export both use this, so they sound the same. */
import type { AudioClip, Project } from './schema.ts'
import { endOf } from './motion.ts'
import { stretches } from './ramp.ts'
import { silent } from './tracks.ts'

export type Span = [from: number, to: number]
export type Point = { t: number; g: number }
/** It is already low when the first word lands, and comes back gently. Pauses shorter than the gap don't bring it back. */
const BEFORE = 0.25, AFTER = 0.6, GAP = 0.9
export const DUCK = 14

const speaks = (p: Project) => [
  ...p.audio.filter(c => c.voice && c.volume > 0 && !silent(p, c)).map(c => ({ assetId: c.assetId, start: c.start, end: c.start + c.duration, from: c.offset, speed: 1 })),
  ...p.layers.flatMap(l => l.type === 'video' && !l.hidden && l.volume > 0 && !silent(p, l) && p.assets.find(a => a.id === l.assetId)?.hasAudio ? stretches(l, l.trim, l.trim + endOf(p, l) - l.start).map(s => ({ assetId: l.assetId, start: l.start + s.from - l.trim, end: l.start + s.to - l.trim, from: s.file, speed: s.speed })) : []),
]
/**
 * Everything someone may be talking in. An imported voiceover isn't marked as speech, so any sound counts
 * unless it is known to be something else: music that makes way for speech, or an effect from the library.
 */
export const spoken = (p: Project, library: { id: string; kind: string }[]) => [...speaks(p), ...p.audio.filter(c => {
  if (c.voice || c.duck || c.volume <= 0 || c.duration < 1 || silent(p, c)) return false
  const from = p.assets.find(a => a.id === c.assetId)?.library, kind = from && library.find(s => s.id === from)?.kind
  return kind !== 'effect' && kind !== 'music'
}).map(c => ({ assetId: c.assetId, start: c.start, end: c.start + c.duration, from: c.offset, speed: 1 }))].sort((a, b) => a.start - b.start)
/** The same as long as the same things are said at the same times, so it shows when captions are out of date. */
export const spokenKey = (p: Project, library: { id: string; kind: string }[]) => spoken(p, library).map(s => [s.assetId, s.start, s.end, s.from, s.speed].map(v => typeof v === 'number' ? Math.round(v * 100) : v).join(',')).join(' ')
/** The files that have to be listened to before anything can be lowered. */
export const spokenFiles = (p: Project) => p.audio.some(c => c.duck > 0) ? [...new Set(speaks(p).map(s => s.assetId))] : []

/** When anything is being said, in seconds of the video. */
export function speech(p: Project, heard: (assetId: string) => Span[] | undefined): Span[] {
  const all = speaks(p).flatMap(s => (heard(s.assetId) ?? []).map(([a, b]): Span => [Math.max(s.start, s.start + (a - s.from) / s.speed), Math.min(s.end, s.start + (b - s.from) / s.speed)])).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])
  const out: Span[] = []
  for (const s of all) { const last = out.at(-1); if (last && s[0] - last[1] < GAP) last[1] = Math.max(last[1], s[1]); else out.push([...s]) }
  return out
}
/** How loud a lowered clip is over time, as points joined by straight lines. Times count from the clip's start. */
export function duckPoints(c: AudioClip, spans: Span[]): Point[] {
  if (!c.duck) return []
  const g = 10 ** (-c.duck / 20)
  return spans.filter(([a, b]) => b + AFTER > c.start && a - BEFORE < c.start + c.duration).flatMap(([a, b]) => [{ t: a - BEFORE, g: 1 }, { t: a, g }, { t: b, g }, { t: b + AFTER, g: 1 }].map(x => ({ t: x.t - c.start, g: x.g })))
}
export function duckAt(points: Point[], t: number) {
  const i = points.findIndex(x => x.t > t)
  if (i <= 0) return i ? points.at(-1)?.g ?? 1 : points[0].g
  const a = points[i - 1], b = points[i]
  return a.g + (b.g - a.g) * (t - a.t) / (b.t - a.t)
}
/** The same line as a formula for FFmpeg. Halving it each time keeps hours of talking quick to work out. */
export function duckFormula(points: Point[]): string {
  const f = (x: number) => x.toFixed(5), part = (lo: number, hi: number): string => {
    if (hi - lo > 1) { const mid = (lo + hi) >> 1; return `if(lt(t,${f(points[mid].t)}),${part(lo, mid)},${part(mid, hi)})` }
    const a = points[lo], b = points[hi]
    return Math.abs(a.g - b.g) < 1e-6 ? f(a.g) : `(${f(a.g)}+(${f((b.g - a.g) / (b.t - a.t))})*(t-(${f(a.t)})))`
  }
  const end = points.length - 1
  return `if(lt(t,${f(points[0].t)}),1,if(gte(t,${f(points[end].t)}),1,${part(0, end)}))`
}
