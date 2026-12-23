import { spawn } from 'node:child_process'
import { readFile, rename, writeFile } from 'node:fs/promises'
import type { Span } from '../shared/duck.ts'
import { FFMPEG } from './ffmpeg.ts'

const RATE = 8000, STEP = 400
/** Finds where a recording is louder than its own background. Everything is judged against the file itself, so a quiet microphone works too. */
export function loudParts(levels: number[], step: number): Span[] {
  const top = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.95)] ?? 0, line = Math.max(0.0025, top * 0.09), out: Span[] = []
  levels.forEach((v, i) => { if (v < line) return; const last = out.at(-1), at = i * step; if (last && at - last[1] < 0.35) last[1] = at + step; else out.push([at, at + step]) })
  // A single click isn't speech.
  return out.filter(([a, b]) => b - a >= 0.12).map(([a, b]) => [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000])
}
const jobs = new Map<string, Promise<Span[]>>()
/** When a file has someone speaking in it. The answer is kept beside the file, because reading a long one takes a while. */
export function voiceIn(file: string): Promise<Span[]> {
  let job = jobs.get(file)
  if (!job) {
    const kept = file.replace(/\.\w+$/, '.voice.json')
    job = (async () => {
      try { return JSON.parse(await readFile(kept, 'utf8')) as Span[] } catch { /* not worked out yet */ }
      const levels: number[] = [], child = spawn(FFMPEG, ['-v', 'error', '-nostdin', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
      let rest: Buffer = Buffer.alloc(0)
      child.stdout.on('data', (d: Buffer) => {
        const b = rest.length ? Buffer.concat([rest, d]) : d
        let i = 0
        for (; i + STEP * 2 <= b.length; i += STEP * 2) { let sum = 0; for (let k = 0; k < STEP; k++) { const v = b.readInt16LE(i + k * 2) / 32768; sum += v * v } levels.push(Math.sqrt(sum / STEP)) }
        rest = b.subarray(i)
      })
      const code = await new Promise<number | null>((ok, no) => { child.on('error', no); child.on('close', ok) })
      if (code !== 0) throw new Error('The sound could not be read.')
      const found = loudParts(levels, STEP / RATE)
      await writeFile(`${kept}.part`, JSON.stringify(found)).then(() => rename(`${kept}.part`, kept)).catch(() => {})
      return found
    })()
    jobs.set(file, job); job.catch(() => jobs.delete(file))
  }
  return job
}
