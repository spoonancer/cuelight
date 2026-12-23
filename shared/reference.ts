/** Getting yt-dlp, and the reference video being fetched or studied right now. */
export type ReferenceState = { version: string; percent: number | null; job: { label: string; percent: number | null } | null }

export type Shots = { count: number; average: number; middle: number; shortest: number; longest: number }
const r2 = (n: number) => Math.round(n * 100) / 100
/** How a video is paced, from the moments where the picture changes at once. */
export function pacing(cuts: number[], seconds: number): { shots: Shots; pace: { from: number; to: number; cuts: number }[] } {
  const edges = [0, ...cuts, seconds], long = edges.slice(1).map((t, i) => t - edges[i]).filter(n => n > 0), sorted = [...long].sort((a, b) => a - b), parts = Math.min(10, Math.max(1, Math.round(seconds / 5))), step = seconds / parts
  return { shots: { count: long.length, average: r2(seconds / Math.max(1, long.length)), middle: r2(sorted[Math.floor(sorted.length / 2)] ?? seconds), shortest: r2(sorted[0] ?? seconds), longest: r2(sorted.at(-1) ?? seconds) },
    pace: Array.from({ length: parts }, (_, i) => ({ from: r2(i * step), to: r2((i + 1) * step), cuts: cuts.filter(t => t >= i * step && t < (i + 1) * step).length })) }
}
/** The moments worth seeing first: one from every shot, or evenly spread when there are too many shots. */
export function moments(cuts: number[], from: number, to: number, most: number): number[] {
  const edges = [from, ...cuts.filter(t => t > from + 0.05 && t < to - 0.05), to], n = edges.length - 1
  // One long shot still changes, so few shots are filled up with more moments from the longest ones.
  const parts = n > most ? Array.from({ length: most }, (_, i): [number, number] => [from + (to - from) * i / most, from + (to - from) * (i + 1) / most]) : edges.slice(1).map((t, i): [number, number] => [edges[i], t])
  while (parts.length < most) { const i = parts.reduce((b, p, i) => p[1] - p[0] > parts[b][1] - parts[b][0] ? i : b, 0), [a, b] = parts[i]; if (b - a < 1.5) break; parts.splice(i, 1, [a, (a + b) / 2], [(a + b) / 2, b]) }
  return parts.map(([a, b]) => r2((a + b) / 2))
}
/** The sites named in what the person wrote, so a link only ever goes where they pointed. */
export const sitesIn = (text: string) => [...text.toLowerCase().matchAll(/(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?=[/:?#\s)\]>"',.]|$)/g)].map(m => site(m[1]))
export const site = (host: string) => { const h = host.toLowerCase().replace(/^(www|m|music)\./, ''); return h === 'youtu.be' ? 'youtube.com' : h === 'twitter.com' ? 'x.com' : h }
