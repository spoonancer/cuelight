/** Things worked out from the sound itself: beats, loud moments and the shapes a mouth makes. */
import type { Mouth } from '../shared/schema.ts'
import type { Word } from '../shared/words.ts'
import { run } from './ffmpeg.ts'

async function samples(file: string, rate: number): Promise<Float32Array> {
  const r = await run(['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'])
  if (r.code !== 0) throw new Error('The sound could not be read.')
  const out = new Float32Array(r.stdout.length >> 1)
  for (let i = 0; i < out.length; i++) out[i] = r.stdout.readInt16LE(i * 2) / 32768
  return out
}
/** Splits sound in low, middle and high, and gives how strong each is in every step. */
function bands(x: Float32Array, rate: number, step: number) {
  const n = Math.floor(x.length / step), low = new Float32Array(n), mid = new Float32Array(n), high = new Float32Array(n), a = 1 - Math.exp(-2 * Math.PI * 180 / rate), b = 1 - Math.exp(-2 * Math.PI * 1800 / rate)
  let p = 0, q = 0
  for (let i = 0; i < n; i++) { let l = 0, m = 0, h = 0; for (let k = i * step; k < (i + 1) * step; k++) { p += a * (x[k] - p); q += b * (x[k] - q); l += p * p; m += (q - p) ** 2; h += (x[k] - q) ** 2 } low[i] = Math.sqrt(l / step); mid[i] = Math.sqrt(m / step); high[i] = Math.sqrt(h / step) }
  return { low, mid, high, n }
}
/** When the beat falls. Finds the tempo that repeats best, then the row of moments that fits both it and the loudest hits. */
export async function beatsIn(file: string): Promise<{ beats: number[]; tempo: number }> {
  const rate = 11025, step = 110, hz = rate / step, x = await samples(file, rate), { low, mid, high, n } = bands(x, rate, step), hit = new Float32Array(n)
  for (const [s, k] of [[low, 1.4], [mid, 1], [high, 0.8]] as const) for (let i = 1; i < n; i++) hit[i] += Math.max(0, Math.log1p(s[i] * 400) - Math.log1p(s[i - 1] * 400)) * k
  if (n < hz * 2) return { beats: [], tempo: 0 }
  // Compared with its own surroundings, so quiet parts count as well.
  const near = Math.round(hz * 0.4), even = new Float32Array(n); let sum = 0
  for (let i = 0; i < n + near; i++) { if (i < n) sum += hit[i]; if (i - near * 2 >= 0) sum -= hit[i - near * 2]; const c = i - near; if (c >= 0 && c < n) even[c] = Math.max(0, hit[c] - sum / (near * 2)) }
  let lag = 0, top = 0
  for (let l = Math.round(hz * 60 / 190); l <= Math.round(hz * 60 / 62); l++) { let s = 0; for (const m of [1, 2, 4]) { let v = 0; for (let i = 0; i + l * m < n; i++) v += even[i] * even[i + l * m]; s += v / (n - l * m || 1) / m } s *= Math.exp(-0.5 * (Math.log2(60 * hz / l / 118) / 0.9) ** 2); if (s > top) { top = s; lag = l } }
  if (!lag || top <= 1e-9) return { beats: [], tempo: 0 }
  const score = new Float32Array(n), back = new Int32Array(n).fill(-1), size = Math.max(...even) || 1
  for (let i = 0; i < n; i++) { let best = 0, from = -1; for (let j = Math.max(0, i - lag * 2); j <= i - Math.round(lag / 2); j++) { const v = score[j] - 6 * Math.log((i - j) / lag) ** 2; if (v > best) { best = v; from = j } } score[i] = even[i] / size * 2 + best; back[i] = from }
  let at = n - 1; for (let i = Math.max(0, n - lag * 2); i < n; i++) if (score[i] > score[at]) at = i
  const beats: number[] = []; for (; at >= 0; at = back[at]) beats.unshift(Math.round(at / hz * 1000) / 1000)
  return { beats, tempo: Math.round(60 * hz / lag) }
}
/** The moments that stand out most: a laugh, a clap, a raised voice. */
export async function peaksIn(file: string, most = 12): Promise<{ at: number; louder: number }[]> {
  const rate = 8000, step = 800, x = await samples(file, rate), n = Math.floor(x.length / step), v = Array.from({ length: n }, (_, i) => { let s = 0; for (let k = i * step; k < (i + 1) * step; k++) s += x[k] * x[k]; return Math.sqrt(s / step) })
  const usual = [...v].filter(a => a > 0.003).sort((a, b) => a - b)[Math.floor(v.filter(a => a > 0.003).length / 2)] ?? 0.01, out: { at: number; louder: number }[] = []
  for (const i of [...v.keys()].sort((a, b) => v[b] - v[a])) { const louder = 20 * Math.log10(v[i] / usual); if (louder < 6 || out.length >= most) break; if (out.every(o => Math.abs(o.at - i / 10) > 1.5)) out.push({ at: i / 10, louder: Math.round(louder) }) }
  return out.sort((a, b) => a.at - b.at)
}
const SHAPES: [RegExp, Mouth][] = [[/[mbp]/, 'M'], [/[ouwqóúöüôûõоуюё]/, 'O'], [/[aáàâäãåhаяあかさたなはまやらわ]/, 'A'], [/[eiyéèêëíìîïfvszcjeиыэе]/, 'E']]
/** What the mouth does through a recording. The words say which shape, the loudness says when it is open at all. */
export async function mouthsIn(file: string, words: Word[]): Promise<[number, Mouth][]> {
  const rate = 16000, step = 640, x = await samples(file, rate), { low, mid, high, n } = bands(x, rate, step), all = Array.from({ length: n }, (_, i) => Math.hypot(low[i], mid[i], high[i])), top = [...all].sort((a, b) => a - b)[Math.floor(n * 0.95)] || 1, quiet = Math.max(0.004, top * 0.1), cues: [number, Mouth][] = []
  const letters: { at: number; to: number; m: Mouth }[] = words.flatMap(w => { const seq = [...w.text.toLowerCase()].flatMap(c => { const s = SHAPES.find(([r]) => r.test(c)); return s ? [s[1]] : [] }).filter((m, i, a) => m !== a[i - 1]); const long = (w.end - w.start) / (seq.length || 1); return seq.map((m, i) => ({ at: w.start + i * long, to: w.start + (i + 1) * long, m })) })
  let k = 0, last: Mouth = 'closed', since = -1
  for (let i = 0; i < n; i++) {
    const t = i * step / rate, v = all[i]
    while (k < letters.length && letters[k].to <= t) k++
    const said = letters[k] && letters[k].at <= t + step / rate ? letters[k].m : null
    let m: Mouth = v < quiet ? 'closed' : said ?? (high[i] > mid[i] * 0.9 ? 'E' : v < top * 0.3 ? 'M' : low[i] > mid[i] * 1.1 ? 'O' : 'A')
    if (m === 'M' && v > top * 0.75) m = 'A'
    // A shape is held for at least two frames of film, or it reads as flicker.
    if (m !== last && t - since >= 0.075) { cues.push([Math.round(t * 1000) / 1000, m]); last = m; since = t }
  }
  if (last !== 'closed') cues.push([Math.round(x.length / rate * 1000) / 1000, 'closed'])
  return cues.slice(0, 30000)
}
