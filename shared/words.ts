/** Spoken words with their times, and how they are grouped into captions. */
export type Word = { text: string; start: number; end: number }
/** Scripts written without spaces, where every piece counts as a word. */
const DENSE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
/** What stands between two words when they are written out. */
export const between = (a: string, b: string) => DENSE.test(a.slice(-1)) && DENSE.test(b[0] ?? '') ? '' : ' '
export type Piece = { text: string; at: number; first: boolean }

/** Stretches of at least 0.12 seconds where a recording is quiet compared with its own speech. */
export function quietParts(levels: number[], step: number): [number, number][] {
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.9)] ?? 0, line = Math.max(0.002, loud * 0.06), out: [number, number][] = []
  let from = -1
  for (let i = 0; i <= levels.length; i++) {
    const quiet = i < levels.length && levels[i] < line
    if (quiet && from < 0) from = i
    if (!quiet && from >= 0) { if ((i - from) * step >= 0.12) out.push([from * step, i * step]); from = -1 }
  }
  return out
}
/**
 * Puts the pieces of words the model heard back together. The model knows about when each one was finished,
 * and the quiet parts of the recording show where speech really stops and starts again.
 */
export function wordsFrom(pieces: Piece[], quiet: [number, number][], length: number): Word[] {
  const raw: { text: string; at: number }[] = []
  for (const p of pieces) {
    const last = raw.at(-1), sign = !/[\p{L}\p{N}]/u.test(p.text)
    if (last && !p.first && !/^\s/.test(p.text) && (sign || !DENSE.test(p.text))) { last.text += p.text; if (!sign) last.at = Math.max(last.at, p.at) } else if (p.text.trim()) raw.push({ text: p.text.trimStart(), at: Math.max(p.at, last?.at ?? 0) })
  }
  const words = raw.map(w => ({ text: w.text.trim(), at: w.at })).filter(w => /[\p{L}\p{N}]/u.test(w.text)), out: Word[] = [], r = (n: number) => Math.round(n * 1000) / 1000
  let start = quiet[0] && quiet[0][0] < 0.05 && quiet[0][1] <= (words[0]?.at ?? 0) + 0.1 ? quiet[0][1] : Math.max(0, (words[0]?.at ?? 0) - 0.5)
  words.forEach((w, i) => {
    const next = words[i + 1], gap = quiet.filter(([a, b]) => a > start + 0.03 && a >= w.at - 0.12 && (next ? b <= next.at + 0.08 : true))[0]
    const end = gap ? gap[0] : next ? Math.min(w.at + 0.08, (w.at + next.at) / 2 + 0.04) : Math.min(length, w.at + 0.4)
    const from = r(start), to = r(Math.max(start + 0.04, end)); out.push({ text: w.text, start: from, end: to })
    start = gap && next ? Math.max(to, gap[1]) : to
  })
  return out
}

/** Splits words into captions that are short enough to read, breaking at pauses and the ends of sentences. */
export function groups<T extends Word>(words: T[], most: number): T[][] {
  const out: T[][] = []
  let size = 0
  for (const w of words) {
    const g = out.at(-1), last = g?.at(-1), long = g && size + 1 + w.text.length > most
    if (!last || long || w.start - last.end > 0.6 || w.start < last.start || /[.!?…。！？]["'”’)]*$/.test(last.text)) { out.push([w]); size = w.text.length } else { g!.push(w); size += 1 + w.text.length }
  }
  return out
}
/** Changes what a caption says, keeping each word that stayed at its time and sharing out the rest. */
export function reword(old: Word[], text: string): Word[] {
  const now = text.split(/\s+/).filter(Boolean)
  if (!now.length || !old.length) return []
  if (now.length === old.length) return old.map((w, i) => ({ ...w, text: now[i] }))
  const from = old[0].start, to = old.at(-1)!.end, letters = now.reduce((n, w) => n + w.length + 1, 0)
  let at = 0
  return now.map(w => { const start = from + (to - from) * at / letters; at += w.length + 1; return { text: w, start: Math.round(start * 1000) / 1000, end: Math.round((from + (to - from) * at / letters) * 1000) / 1000 } })
}
