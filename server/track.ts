import { spawn } from 'node:child_process'
import { FFMPEG } from './ffmpeg.ts'

type Frame = { t: number; px: Uint8Array }
const WIDE = 480, GRID = 26, CHUNK = 6
/** Small gray pictures of a part of a video. */
async function frames(file: string, from: number, long: number, fps: number, w: number, h: number): Promise<Frame[]> {
  const child = spawn(FFMPEG, ['-v', 'error', '-nostdin', '-ss', Math.max(0, from).toFixed(4), '-t', long.toFixed(4), '-i', file, '-an', '-vf', `fps=${fps}:start_time=0,scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const parts: Buffer[] = []
  child.stdout.on('data', (d: Buffer) => parts.push(d))
  await new Promise<void>((ok, no) => { child.on('error', no); child.on('close', () => ok()) })
  const all = Buffer.concat(parts), size = w * h
  return Array.from({ length: Math.floor(all.length / size) }, (_, i) => ({ t: Math.max(0, from) + i / fps, px: all.subarray(i * size, (i + 1) * size) }))
}
/** A square of the picture as numbers around zero with a length of one, so light changes don't matter. */
function patch(px: Uint8Array, w: number, h: number, x: number, y: number, size: number, out = new Float32Array(GRID * GRID)) {
  let sum = 0, n = 0
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    const fx = Math.min(w - 1.001, Math.max(0, x + (i / (GRID - 1) - 0.5) * size)), fy = Math.min(h - 1.001, Math.max(0, y + (j / (GRID - 1) - 0.5) * size)), a = fx | 0, b = fy | 0, q = fx - a, r = fy - b, k = b * w + a
    sum += out[n++] = (px[k] * (1 - q) + px[k + 1] * q) * (1 - r) + (px[k + w] * (1 - q) + px[k + w + 1] * q) * r
  }
  const mean = sum / n; let len = 0
  for (let i = 0; i < n; i++) { out[i] -= mean; len += out[i] * out[i] }
  len = Math.sqrt(len) || 1
  for (let i = 0; i < n; i++) out[i] /= len
  return out
}
const like = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }

export type Tracked = { points: [number, number, number, number][]; /** Seconds of the file between which it was seen. */ from: number; to: number; sure: number }
/**
 * Follows what is at a point of a video, forward and backward from one moment. x, y and size are 0 to 1 across the
 * picture. It compares a small square with the next frame, and slowly learns how that square changes.
 */
export async function follow(file: string, video: { width: number; height: number }, start: { t: number; x: number; y: number; size: number }, from: number, to: number, signal?: AbortSignal): Promise<Tracked> {
  const w = WIDE, h = Math.max(2, Math.round(WIDE * video.height / video.width / 2) * 2), fps = to - from > 90 ? 12 : to - from > 30 ? 20 : 30, base = Math.max(14, start.size * w), tmp = new Float32Array(GRID * GRID)
  const run = async (way: 1 | -1) => {
    const out: [number, number, number, number, number][] = []
    let x = start.x * w, y = start.y * h, k = 1, vx = 0, vy = 0, lost = 0, first: Float32Array | null = null, now: Float32Array | null = null, at = start.t
    while (way > 0 ? at < to - 0.001 : at > from + 0.001) {
      if (signal?.aborted) throw new Error('Stopped')
      const a = way > 0 ? at : Math.max(from, at - CHUNK), long = way > 0 ? Math.min(CHUNK, to - at) : at - a, list = await frames(file, a, long + 0.5 / fps, fps, w, h)
      if (!list.length) break
      if (way < 0) list.reverse()
      for (const f of list) {
        if (!first || !now) { first = patch(f.px, w, h, x, y, base); now = first.slice(); out.push([f.t, x, y, k, 1]); continue }
        const score = (cx: number, cy: number, s: number) => { const p = patch(f.px, w, h, cx, cy, base * s, tmp); return like(p, now!) * 0.6 + like(p, first!) * 0.4 }
        const wide = Math.max(10, base * 0.3) * (1 + lost * 0.25) + Math.hypot(vx, vy), step = Math.max(2, base / 14)
        let best = -2, bx = x, by = y, bk = k
        for (let dy = -wide; dy <= wide; dy += step) for (let dx = -wide; dx <= wide; dx += step) { const cx = x + vx + dx, cy = y + vy + dy; if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue; const s = score(cx, cy, k) - Math.hypot(dx, dy) / wide * 0.04; if (s > best) { best = s; bx = cx; by = cy } }
        for (let s = step / 2; s > 0.1; s /= 2) for (const [dx, dy] of [[-s, 0], [s, 0], [0, -s], [0, s]]) { const v = score(bx + dx, by + dy, k); if (v > best) { best = v; bx += dx; by += dy } }
        for (const q of [0.97, 1.03]) { const s = Math.min(4, Math.max(0.25, k * q)), v = score(bx, by, s) - 0.004; if (v > best) { best = v; bk = s } }
        if (best < 0.42) { if (++lost > fps * 0.8) return out.slice(0, Math.max(1, out.length - lost + 1)); vx *= 0.8; vy *= 0.8; out.push([f.t, x, y, k, best]); continue }
        lost = 0; vx = vx * 0.4 + (bx - x) * 0.6; vy = vy * 0.4 + (by - y) * 0.6; x = bx; y = by; k = bk
        if (best > 0.6) { patch(f.px, w, h, x, y, base * k, tmp); for (let i = 0; i < now.length; i++) now[i] = now[i] * 0.88 + tmp[i] * 0.12; const n = Math.sqrt(like(now, now)) || 1; for (let i = 0; i < now.length; i++) now[i] /= n }
        out.push([f.t, x, y, k, best])
      }
      at = way > 0 ? a + long : a
    }
    return out
  }
  const [after, before] = await Promise.all([start.t < to - 0.02 ? run(1) : [], start.t > from + 0.02 ? run(-1) : []])
  const seen = new Map<string, [number, number, number, number, number]>()
  for (const p of [...before, ...after]) seen.set(p[0].toFixed(3), p)
  const all = [...seen.values()].sort((a, b) => a[0] - b[0])
  // A light smoothing takes out the shiver of single frames.
  const even = (i: number, c: 1 | 2 | 3) => { let s = 0, n = 0; for (let j = -2; j <= 2; j++) { const p = all[i + j]; if (p) { const g = [3, 2, 1][Math.abs(j)]; s += p[c] * g; n += g } } return s / n }
  const r = (v: number) => Math.round(v * 1e5) / 1e5
  return { points: all.map((p, i) => [r(p[0]), r(even(i, 1) / w), r(even(i, 2) / h), r(even(i, 3))]), from: all[0]?.[0] ?? start.t, to: all.at(-1)?.[0] ?? start.t, sure: all.reduce((n, p) => n + p[4], 0) / (all.length || 1) }
}
/** The fewest points that still draw the same line, give or take `off`. */
export function thinned(line: [number, number][], off: number): [number, number][] {
  if (line.length < 3) return line
  const keep = new Uint8Array(line.length); keep[0] = keep[line.length - 1] = 1
  const jobs: [number, number][] = [[0, line.length - 1]]
  while (jobs.length) {
    const [a, b] = jobs.pop()!; let far = off, at = -1
    for (let i = a + 1; i < b; i++) { const q = (line[i][0] - line[a][0]) / (line[b][0] - line[a][0] || 1), d = Math.abs(line[i][1] - (line[a][1] + (line[b][1] - line[a][1]) * q)); if (d > far) { far = d; at = i } }
    if (at > 0) { keep[at] = 1; jobs.push([a, at], [at, b]) }
  }
  return line.filter((_, i) => keep[i])
}
