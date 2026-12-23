/** Pauses and filler words in what is said, as parts someone may want to cut. Nothing here changes the video. */
import type { Word } from './words.ts'

export type Pause = { from: number; to: number; kind: 'pause' | 'filler'; text: string }
/** Sounds people make while thinking. Words that also mean something, such as "like", are left alone. */
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'er', 'erm', 'hmm', 'hm', 'mm', 'mmm', 'eh', 'euh', 'äh', 'ähm', 'este', 'eee'])
export const isFiller = (text: string) => FILLERS.has(text.toLowerCase().replace(/[^\p{L}]/gu, ''))
const r = (n: number) => Math.round(n * 1000) / 1000

/** `least` is the shortest pause worth cutting, and `keep` is the breath left on either side of the words. */
export function pausesIn(words: Word[], end: number, o: { least?: number; keep?: number; fillers?: boolean; edges?: boolean } = {}): Pause[] {
  const least = o.least ?? 0.35, keep = Math.min(o.keep ?? 0.08, least / 3), said = [...words].sort((a, b) => a.start - b.start), out: Pause[] = [], solid = o.fillers === false ? said : said.filter(w => !isFiller(w.text))
  if (o.fillers !== false) for (const w of said) if (isFiller(w.text) && !solid.some(x => x.start < w.end - 0.02 && x.end > w.start + 0.02)) out.push({ from: r(w.start), to: r(w.end), kind: 'filler', text: w.text })
  let at = o.edges === false ? null : 0 as number | null
  for (const w of [...said, null]) {
    const next = w ? w.start : o.edges === false ? null : end
    if (at !== null && next !== null && next - at >= least) { const from = at ? at + keep : 0, to = w ? next - keep : end; if (to - from > 0.05) out.push({ from: r(from), to: r(to), kind: 'pause', text: '' }) }
    if (w) at = Math.max(at ?? 0, w.end)
  }
  return out.sort((a, b) => a.from - b.from)
}
/** Parts put in order, with ones that touch or overlap made into one. */
export function joined(parts: [number, number][], gap = 0.02): [number, number][] {
  const out: [number, number][] = []
  for (const [a, b] of parts.filter(x => x[1] > x[0]).sort((x, y) => x[0] - y[0])) { const last = out.at(-1); if (last && a <= last[1] + gap) last[1] = Math.max(last[1], b); else out.push([a, b]) }
  return out
}
/** Everything between the parts to keep. */
export function besides(keep: [number, number][], end: number): [number, number][] {
  const out: [number, number][] = []; let at = 0
  for (const [a, b] of joined(keep)) { if (a - at > 0.02) out.push([at, a]); at = Math.max(at, b) }
  if (end - at > 0.02) out.push([at, end])
  return out
}
/** Only what lies inside these spans. Silence where nobody was being recorded is not a pause: a title or a scene may be showing. */
export const within = (list: Pause[], spans: [number, number][], least: number) => list.flatMap(q => joined(spans).flatMap(([a, b]): Pause[] => { const from = Math.max(q.from, a), to = Math.min(q.to, b); return to - from >= Math.min(least, q.to - q.from) - 0.001 ? [{ ...q, from: r(from), to: r(to) }] : [] }))
