import { z } from 'zod'

/** Sounds made from numbers instead of a paid service. A recipe is only data, so nothing an assistant writes is ever run as a program. */
const num = z.number().finite(), hz = num.min(20).max(20000)
export const partSchema = z.strictObject({
  wave: z.enum(['sine', 'triangle', 'square', 'saw', 'noise']).default('sine').describe('noise for air, clicks, paper and whooshes; sine for soft tones; triangle for plucks; square and saw for retro and buzzing'),
  at: num.min(0).max(60).default(0).describe('seconds into the sound'),
  seconds: num.min(0.002).max(60).default(0.1),
  freq: hz.default(440).describe('pitch in Hz. Noise ignores it'), toFreq: hz.optional().describe('glides to this pitch by the end'),
  attack: num.min(0).max(30).default(0.002).describe('seconds to reach full volume'), hold: num.min(0).max(60).default(0).describe('seconds at full volume. Then it dies away to nothing by the end'),
  volume: num.min(0).max(1).default(0.8),
  filter: z.enum(['none', 'low', 'high', 'band']).default('none').describe('low keeps what is below cutoff, high what is above, band what is around it'), cutoff: hz.default(2000), toCutoff: hz.optional().describe('sweeps to this by the end; makes whooshes move'), q: num.min(0.3).max(30).default(0.8).describe('how sharp the filter is. 8 or more rings'),
  fmRatio: num.min(0).max(20).default(0).describe('adds overtones: 1.4 or 3.5 for bells and metal, 1 or 2 for keys. 0 is off'), fmDepth: num.min(0).max(20).default(2).describe('how strong they are at the start'),
  wobble: num.min(0).max(12).default(0).describe('vibrato in semitones'), wobbleRate: num.min(0.1).max(40).default(6),
  pan: num.min(-1).max(1).default(0),
  repeat: z.number().int().min(1).max(300).default(1), every: num.min(0.005).max(30).default(0.12).describe('seconds between repeats'), vary: num.min(0).max(1).default(0).describe('makes repeats differ in time, pitch and volume, as in typing. 0.3 is natural'),
})
export const recipeSchema = z.strictObject({ parts: z.array(partSchema).min(1).max(400), room: num.min(0).max(1).default(0).describe('echo of a room. 0.1 to 0.2 for a natural space, 0.5 for a hall'), loop: z.boolean().default(false).describe('joins the end to the start without a click, for backgrounds') })
export type Recipe = z.infer<typeof recipeSchema>
export const RATE = 48000

/** Starting points that are known to work. The guide shows them, and the tests listen to each. */
export const RECIPES: Record<string, z.input<typeof recipeSchema>> = {
  'mouse click': { parts: [{ wave: 'noise', seconds: 0.012, attack: 0.0005, filter: 'band', cutoff: 3200, q: 1.5 }, { freq: 1900, toFreq: 900, seconds: 0.018, attack: 0.0005, volume: 0.35 }, { wave: 'noise', at: 0.075, seconds: 0.01, attack: 0.0005, filter: 'band', cutoff: 4200, q: 1.5, volume: 0.45 }], room: 0.04 },
  'soft pop, window opens': { parts: [{ freq: 280, toFreq: 720, seconds: 0.11, attack: 0.004, volume: 0.8 }, { wave: 'noise', seconds: 0.02, filter: 'high', cutoff: 3000, volume: 0.12 }], room: 0.08 },
  'window closes': { parts: [{ freq: 620, toFreq: 210, seconds: 0.13, attack: 0.003 }], room: 0.08 },
  'camera whoosh': { parts: [{ wave: 'noise', seconds: 0.7, attack: 0.32, filter: 'band', cutoff: 350, toCutoff: 2600, q: 0.9, pan: -0.3 }, { wave: 'noise', at: 0.04, seconds: 0.66, attack: 0.36, filter: 'low', cutoff: 700, q: 0.7, volume: 0.5, pan: 0.3 }], room: 0.15 },
  'typing, 1.5 seconds': { parts: [{ wave: 'noise', seconds: 0.022, attack: 0.0005, filter: 'band', cutoff: 2300, q: 1.2, repeat: 14, every: 0.105, vary: 0.35 }, { freq: 190, toFreq: 120, seconds: 0.03, attack: 0.001, volume: 0.35, repeat: 14, every: 0.105, vary: 0.35 }], room: 0.05 },
  'message chime': { parts: [{ freq: 880, seconds: 0.35, fmRatio: 2, fmDepth: 0.6, volume: 0.6 }, { freq: 1318.5, at: 0.11, seconds: 0.55, fmRatio: 2, fmDepth: 0.6, volume: 0.6 }], room: 0.25 },
  'success': { parts: [523.25, 659.25, 783.99, 1046.5].map((freq, i) => ({ wave: 'triangle' as const, freq, at: i * 0.085, seconds: 0.45, volume: 0.5 })), room: 0.25 },
  'error': { parts: [{ wave: 'square', freq: 196, seconds: 0.14, hold: 0.09, filter: 'low', cutoff: 1400, volume: 0.6 }, { wave: 'square', freq: 147, at: 0.17, seconds: 0.26, hold: 0.16, filter: 'low', cutoff: 1200, volume: 0.6 }] },
  'deep impact': { parts: [{ freq: 130, toFreq: 38, seconds: 1.1, attack: 0.002, volume: 1 }, { wave: 'noise', seconds: 0.25, filter: 'low', cutoff: 1800, toCutoff: 200, volume: 0.5 }], room: 0.4 },
  'bell': { parts: [{ freq: 660, seconds: 1.8, fmRatio: 3.5, fmDepth: 2.4 }], room: 0.35 },
  'rising tension, 2 seconds': { parts: [{ wave: 'noise', seconds: 2, attack: 1.9, filter: 'band', cutoff: 300, toCutoff: 6000, q: 1.5 }, { wave: 'saw', freq: 110, toFreq: 440, seconds: 2, attack: 1.9, filter: 'low', cutoff: 400, toCutoff: 3000, volume: 0.3 }], room: 0.2 },
}

/** How long a recipe lasts, with the last of its echo. */
export function lengthOf(r: Recipe) { return Math.max(...r.parts.map(p => p.at + (p.repeat - 1) * p.every * (1 + p.vary * 0.3) + p.seconds)) + (r.loop ? 0 : r.room * 1.6) }
/** What a recipe costs to work out, in seconds of a single tone. */
export const effort = (r: Recipe) => r.parts.reduce((n, p) => n + p.seconds * p.repeat, 0)

function random(seed: number) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
/** Rounds off the corner of a square or saw wave, which would otherwise add harsh false notes. */
function corner(t: number, dt: number) { if (t < dt) { t /= dt; return t + t - t * t - 1 } if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1 } return 0 }

/** Left and right, each sample between -1 and 1. The same recipe always gives the same sound. */
export function render(r: Recipe): [Float32Array, Float32Array] {
  const size = Math.max(1, Math.ceil(lengthOf(r) * RATE)), L = new Float32Array(size), R = new Float32Array(size), next = random(20261223)
  for (const p of r.parts) for (let k = 0; k < p.repeat; k++) {
    const off = p.vary * (k ? 1 : 0), tune = 1 + (next() - 0.5) * 0.5 * p.vary, loud = p.volume * (1 - next() * 0.6 * p.vary)
    const start = Math.round((p.at + k * p.every + (next() - 0.5) * 0.6 * p.every * off) * RATE), n = Math.max(1, Math.round(p.seconds * RATE)), rise = Math.min(p.attack, p.seconds * 0.98) * RATE, flat = Math.min(rise + p.hold * RATE, n * 0.98)
    const gl = Math.cos((p.pan + 1) * Math.PI / 4), gr = Math.sin((p.pan + 1) * Math.PI / 4)
    let phase = 0, mod = 0, low = 0, band = 0, f = p.cutoff, g = 0, a1 = 0
    for (let i = 0; i < n; i++) {
      const u = i / n, t = i / RATE
      const env = i < rise ? 0.5 - 0.5 * Math.cos(Math.PI * i / rise) : i < flat ? 1 : ((Math.exp(-5 * (i - flat) / (n - flat)) - 0.006738) / 0.993262)
      let v: number
      if (p.wave === 'noise') v = next() * 2 - 1
      else {
        let hz = (p.toFreq ? p.freq * (p.toFreq / p.freq) ** u : p.freq) * tune
        if (p.wobble) hz *= 2 ** (p.wobble / 12 * Math.sin(2 * Math.PI * p.wobbleRate * t))
        hz = Math.min(hz, RATE * 0.45)
        const dt = hz / RATE
        phase += dt; phase -= Math.floor(phase); mod += dt * p.fmRatio; mod -= Math.floor(mod)
        const bend = p.fmRatio ? p.fmDepth * env * Math.sin(2 * Math.PI * mod) / (2 * Math.PI) : 0
        let x = phase + bend; x -= Math.floor(x)
        v = p.wave === 'sine' ? Math.sin(2 * Math.PI * x) : p.wave === 'triangle' ? 1 - 4 * Math.abs(x - 0.5) : p.wave === 'saw' ? (2 * x - 1 - corner(x, dt)) * 0.7 : ((x < 0.5 ? 1 : -1) + corner(x, dt) - corner((x + 0.5) % 1, dt)) * 0.6
      }
      if (p.filter !== 'none') {
        // A state variable filter, which stays steady while its cutoff moves.
        if (i % 16 === 0) { f = Math.min(p.toCutoff ? p.cutoff * (p.toCutoff / p.cutoff) ** u : p.cutoff, RATE * 0.45); g = Math.tan(Math.PI * f / RATE); a1 = 1 / (1 + g * (g + 1 / p.q)) }
        const v3 = v - low, v1 = a1 * band + a1 * g * v3, v2 = low + a1 * g * band + a1 * g * g * v3
        band = 2 * v1 - band; low = 2 * v2 - low
        v = p.filter === 'low' ? v2 : p.filter === 'high' ? v - v1 / p.q - v2 : v1 / p.q
      }
      const at = start + i
      if (at < 0 || at >= size) continue
      v *= env * loud; L[at] += v * gl; R[at] += v * gr
    }
  }
  if (r.room) for (const [out, spread] of [[L, 0], [R, 23]] as const) {
    const wet = new Float32Array(size), back = 0.7 + r.room * 0.2
    for (const d of [1557, 1617, 1491, 1422, 1277, 1356]) { const line = new Float32Array(d + spread); let k = 0, soft = 0; for (let i = 0; i < size; i++) { const y = line[k]; soft = y * 0.7 + soft * 0.3; line[k] = out[i] + soft * back; if (++k === line.length) k = 0; wet[i] += y / 6 } }
    for (const d of [225, 556]) { const line = new Float32Array(d + spread); let k = 0; for (let i = 0; i < size; i++) { const y = line[k], x = wet[i]; line[k] = x + y * 0.5; if (++k === line.length) k = 0; wet[i] = y - x * 0.5 } }
    for (let i = 0; i < size; i++) out[i] += wet[i] * r.room * 1.4
  }
  if (r.loop) {
    // The end fades into a copy of the beginning, so it can be laid end to end.
    const n = Math.min(Math.floor(size / 4), RATE / 4)
    for (const out of [L, R]) for (let i = 0; i < n; i++) { const k = i / n; out[size - n + i] = out[size - n + i] * (1 - k) + out[i] * k }
    const cut: [Float32Array, Float32Array] = [L.slice(n), R.slice(n)]; level(cut); return cut
  }
  for (let i = 0, n = Math.min(size, 240); i < n; i++) { L[size - 1 - i] *= i / n; R[size - 1 - i] *= i / n }
  level([L, R]); return [L, R]
}
/** Every sound comes out equally strong, so its volume on the timeline means the same as for any other. */
function level(both: Float32Array[]) { let top = 0; for (const c of both) for (const v of c) top = Math.max(top, Math.abs(v)); if (top > 1e-5) for (const c of both) for (let i = 0; i < c.length; i++) c[i] *= 0.84 / top }

/** A 16-bit stereo WAV file. */
export function wav([L, R]: [Float32Array, Float32Array]) {
  const out = new DataView(new ArrayBuffer(44 + L.length * 4)), word = (at: number, s: string) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)))
  word(0, 'RIFF'); out.setUint32(4, 36 + L.length * 4, true); word(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true); out.setUint32(24, RATE, true); out.setUint32(28, RATE * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true); word(36, 'data'); out.setUint32(40, L.length * 4, true)
  for (let i = 0; i < L.length; i++) { out.setInt16(44 + i * 4, Math.round(L[i] * 32767), true); out.setInt16(46 + i * 4, Math.round(R[i] * 32767), true) }
  return new Uint8Array(out.buffer)
}
