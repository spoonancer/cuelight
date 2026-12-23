/**
 * Everything done to the pixels of a layer: color, tables of colors, green screens, blocks and perspective. It is one
 * step, worked out here on the processor and in web/src/fx.ts on the graphics card with the same sums.
 */
import type { Grade } from './schema.ts'

/** A color table from a .cube file: `size` values on each side, red changing fastest. */
export type Lut = { size: number; data: Uint8Array }
export type Fx = {
  /** The size of the picture that comes out. */
  w: number; h: number
  /** Takes a point of the result to a point of the source, or null when they are the same. */
  back: number[] | null
  grade: Grade | null; lut: Lut | null
  key: { r: number; g: number; b: number; amount: number; soft: number } | null
  /** Size of the blocks in pixels. */
  blocks: number
  seed: number
}

export function parseCube(text: string): Lut {
  let size = 0, lo = [0, 0, 0], hi = [1, 1, 1]
  const values: number[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line[0] === '#') continue
    const parts = line.split(/\s+/)
    if (parts[0] === 'LUT_3D_SIZE') { size = Number(parts[1]); if (!Number.isInteger(size) || size < 2 || size > 129) throw new Error('This .cube file has a size Cuelight can\'t use.') }
    else if (parts[0] === 'LUT_1D_SIZE') throw new Error('This is a 1D .cube file. Cuelight needs a 3D one.')
    else if (parts[0] === 'DOMAIN_MIN') lo = parts.slice(1, 4).map(Number)
    else if (parts[0] === 'DOMAIN_MAX') hi = parts.slice(1, 4).map(Number)
    else if (/^[-+.\d]/.test(line)) { if (parts.length < 3) throw new Error('This .cube file is damaged.'); for (let i = 0; i < 3; i++) values.push(Number(parts[i])) }
  }
  if (lo.some(v => v !== 0) || hi.some(v => v !== 1)) throw new Error('This .cube file is for a range of colors Cuelight doesn\'t use.')
  if (!size || values.length !== size ** 3 * 3 || values.some(v => !Number.isFinite(v))) throw new Error('This .cube file is damaged or not finished.')
  const data = new Uint8Array(size ** 3 * 4)
  for (let i = 0; i < size ** 3; i++) { for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(Math.min(1, Math.max(0, values[i * 3 + c])) * 255); data[i * 4 + 3] = 255 }
  return { size, data }
}

/** The matrix that takes the unit square's corners to four points. */
function square(q: [number, number][]): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q, dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3, den = dx1 * dy2 - dx2 * dy1
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1]
}
export function invert(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / det)
}
/** For a picture of a size whose corners land on four points: from a place in the result back to a place in the picture. */
export function backTo(corners: [number, number][], w: number, h: number): number[] {
  const m = invert(square(corners))
  return [...m.slice(0, 3).map(v => v * w), ...m.slice(3, 6).map(v => v * h), ...m.slice(6)]
}

/** What a color becomes. The shader does exactly this. All values are 0 to 1. */
function colored(c: number[], fx: Fx, x: number, y: number) {
  const g = fx.grade
  if (!g) return
  const gain = 2 ** (g.exposure / 2.2), k = g.contrast >= 0 ? 1 + g.contrast * 1.5 : 1 + g.contrast, t = g.temperature * 0.18
  c[0] = ((c[0] * gain * (1 + t)) - 0.5) * k + 0.5; c[1] = ((c[1] * gain) - 0.5) * k + 0.5; c[2] = ((c[2] * gain * (1 - t)) - 0.5) * k + 0.5
  const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], s = 1 + g.saturation
  for (let i = 0; i < 3; i++) c[i] = Math.min(1, Math.max(0, l + (c[i] - l) * s))
  if (fx.lut) {
    const n = fx.lut.size, d = fx.lut.data, p = [c[0] * (n - 1), c[1] * (n - 1), c[2] * (n - 1)], b = p.map(v => Math.min(n - 2, Math.floor(v))), f = [p[0] - b[0], p[1] - b[1], p[2] - b[2]]
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0
      for (let z = 0; z < 2; z++) for (let yy = 0; yy < 2; yy++) for (let xx = 0; xx < 2; xx++) sum += d[((b[2] + z) * n * n + (b[1] + yy) * n + b[0] + xx) * 4 + ch] * (xx ? f[0] : 1 - f[0]) * (yy ? f[1] : 1 - f[1]) * (z ? f[2] : 1 - f[2])
      c[ch] += (sum / 255 - c[ch]) * g.lutAmount
    }
  }
  if (g.vignette) { const u = x / fx.w - 0.5, v = y / fx.h - 0.5, q = Math.min(1, Math.max(0, (Math.sqrt(u * u + v * v) - 0.28) / 0.47)), m = 1 - g.vignette * q * q * (3 - 2 * q); c[0] *= m; c[1] *= m; c[2] *= m }
  if (g.grain) { const n = (speck(x, y, fx.seed) - 0.5) * g.grain * 0.32; c[0] += n; c[1] += n; c[2] += n }
}
function speck(x: number, y: number, seed: number) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1274126177)) | 0
  h = Math.imul(h ^ (h >>> 13), 1103515245); h ^= h >>> 16
  return (h >>> 0) / 4294967295
}
/** How much of a pixel stays when one color is taken out: 0 none of it, 1 all. */
export function kept(r: number, g: number, b: number, k: NonNullable<Fx['key']>) {
  const u = (R: number, G: number, B: number) => -0.1146 * R - 0.3854 * G + 0.5 * B, v = (R: number, G: number, B: number) => 0.5 * R - 0.4542 * G - 0.0458 * B
  const d = Math.hypot(u(r, g, b) - u(k.r, k.g, k.b), v(r, g, b) - v(k.r, k.g, k.b)), lo = k.amount * 0.6
  return Math.min(1, Math.max(0, (d - lo) / Math.max(0.001, k.soft * 0.6)))
}
/** Works out every pixel here. `src` and the result are ordinary RGBA, not multiplied by their transparency. */
export function work(src: { data: Uint8ClampedArray | Uint8Array; width: number; height: number }, fx: Fx): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(fx.w * fx.h * 4), { data: d, width: W, height: H } = src, m = fx.back, c = [0, 0, 0]
  for (let y = 0; y < fx.h; y++) for (let x = 0; x < fx.w; x++) {
    let sx = x + 0.5, sy = y + 0.5, r = 0, g = 0, b = 0, a = 0
    if (fx.blocks > 1) { sx = (Math.floor(sx / fx.blocks) + 0.5) * fx.blocks; sy = (Math.floor(sy / fx.blocks) + 0.5) * fx.blocks }
    if (m) {
      const q = m[6] * sx + m[7] * sy + m[8]
      if (q <= 0) continue
      const px = (m[0] * sx + m[1] * sy + m[2]) / q - 0.5, py = (m[3] * sx + m[4] * sy + m[5]) / q - 0.5
      if (px < -1 || py < -1 || px > W || py > H) continue
      const x0 = Math.floor(px), y0 = Math.floor(py), fx1 = px - x0, fy = py - y0
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const X = x0 + i, Y = y0 + j
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue
        const o = (Y * W + X) * 4, k = (i ? fx1 : 1 - fx1) * (j ? fy : 1 - fy) * d[o + 3]
        r += d[o] * k; g += d[o + 1] * k; b += d[o + 2] * k; a += k
      }
      if (a < 0.5) continue
      r /= a; g /= a; b /= a
    } else {
      const o = (Math.min(H - 1, Math.floor(sy)) * W + Math.min(W - 1, Math.floor(sx))) * 4
      a = d[o + 3]; if (!a) continue
      r = d[o]; g = d[o + 1]; b = d[o + 2]
    }
    c[0] = r / 255; c[1] = g / 255; c[2] = b / 255
    if (fx.key) {
      const k = kept(c[0], c[1], c[2], fx.key); if (!k) continue
      a *= k
      // A green screen leaves some of its color on the edges.
      if (fx.key.g > fx.key.r && fx.key.g > fx.key.b) c[1] = Math.min(c[1], Math.max(c[0], c[2])); else if (fx.key.b > fx.key.r && fx.key.b > fx.key.g) c[2] = Math.min(c[2], Math.max(c[0], c[1]))
    }
    colored(c, fx, x, y)
    const o = (y * fx.w + x) * 4
    out[o] = c[0] * 255; out[o + 1] = c[1] * 255; out[o + 2] = c[2] * 255; out[o + 3] = a
  }
  return out
}
