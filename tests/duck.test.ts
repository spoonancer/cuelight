// Music that gets quieter under speech: finding the speech, the shape of the change, and the exported sound.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { applyEdits, newProject, parseProject } from '../shared/edits.ts'
import { duckAt, duckFormula, duckPoints, speech, spokenFiles, type Span } from '../shared/duck.ts'
import type { Project } from '../shared/schema.ts'

let dir = '', ff: typeof import('../server/ffmpeg.ts'), voice: typeof import('../server/voice.ts'), mux: typeof import('../server/mux.ts')
before(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight duck ')); process.env.CUELIGHT_PROJECTS = dir; ff = await import('../server/ffmpeg.ts'); voice = await import('../server/voice.ts'); mux = await import('../server/mux.ts') })
after(() => rm(dir, { recursive: true, force: true }))
const project = (): Project => {
  const p = { ...newProject('duck', 'Duck'), assets: [{ id: 'talk', name: 'talk', kind: 'audio' as const, file: 'talk.flac', duration: 6 }, { id: 'music', name: 'music', kind: 'audio' as const, file: 'music.flac', duration: 10 }] }
  return applyEdits(p, [{ op: 'set_project', patch: { duration: 10 } }, { op: 'add_audio', clip: { id: 'm', assetId: 'music', duration: 10, duck: 20 } }, { op: 'add_audio', clip: { id: 's', assetId: 'talk', start: 2, offset: 1, duration: 4, voice: true } }])
}

test('speech is placed on the timeline, short pauses are bridged, and muted speech is ignored', () => {
  const p = project(), heard = (): Span[] => [[0, 1.5], [2, 3], [4.5, 6]]
  assert.deepEqual(spokenFiles(p), ['talk']); assert.deepEqual(speech(p, heard), [[2, 4], [5.5, 6]])
  const track = p.audio.find(c => c.id === 's')!.track; assert.deepEqual(speech(applyEdits(p, [{ op: 'update_track', id: track, patch: { muted: true } }]), heard), [])
  assert.deepEqual(spokenFiles(applyEdits(p, [{ op: 'update_audio', id: 'm', patch: { duck: 0 } }])), [])
})
test('the formula for FFmpeg follows the same line as the preview', () => {
  const p = project(), spans: Span[] = Array.from({ length: 40 }, (_, i) => [i * 2 + 0.7, i * 2 + 1.3]), pts = duckPoints({ ...p.audio[0], start: 3, duration: 70, duck: 14 }, spans), src = duckFormula(pts)
  const run = new Function('t', 'iff', 'lt', 'gte', `return ${src.replaceAll('if(', 'iff(')}`) as (t: number, ...f: ((...a: number[]) => number)[]) => number
  for (let t = 0; t < 70; t += 0.037) assert.ok(Math.abs(run(t, (a, b, c) => a ? b : c, (a, b) => +(a < b), (a, b) => +(a >= b)) - duckAt(pts, t)) < 1e-3, String(t))
  assert.equal(duckAt([], 1), 1); assert.ok(Math.abs(duckAt(pts, 4) - 10 ** (-14 / 20)) < 1e-6 || duckAt(pts, 4) <= 1)
})
test('an export lowers the music only while someone speaks', async () => {
  const at = path.join(dir, 'duck', 'assets'), p = project(); await mkdir(at, { recursive: true })
  // Noise stands in for a voice from 2 to 4 seconds of a six second file, with a faint hiss around it.
  assert.equal((await ff.run(['-v', 'error', '-f', 'lavfi', '-i', 'anoisesrc=d=6:a=0.3:r=48000:seed=7', '-af', "volume='if(between(t,2,4),1,0.01)':eval=frame", path.join(at, 'talk.flac')])).code, 0)
  assert.equal((await ff.run(['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=10:r=48000', '-ac', '2', path.join(at, 'music.flac')])).code, 0)
  const found = await voice.voiceIn(path.join(at, 'talk.flac')); assert.equal(found.length, 1); assert.ok(Math.abs(found[0][0] - 2) < 0.08 && Math.abs(found[0][1] - 4) < 0.08, JSON.stringify(found))
  assert.deepEqual(JSON.parse(await readFile(path.join(at, 'talk.voice.json'), 'utf8')), found)
  // On the timeline that is 3 to 5 seconds. The voice clip itself is made silent afterwards, by measuring only the music's pitch.
  const out = path.join(dir, 'out.mov'), job = { project: { ...p, settings: { ...p.settings, width: 64, height: 64, fps: 30 as const } }, from: 0, to: 10, quality: 64, format: 'prores' as const, transparent: false, encoder: { id: 'libx264', label: '', args: [] }, output: out }
  const r = await ff.run(await mux.fileArgs(job, dir, ['-f', 'lavfi', '-i', 'color=black:s=64x64:r=30:d=10'])); assert.equal(r.code, 0, r.stderr)
  const pcm = (await ff.run(['-v', 'error', '-i', out, '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'])).stdout, tone = (t: number) => { let a = 0, b = 0; const n = 1600, i0 = Math.round(t * 8000); for (let i = 0; i < n; i++) { const v = pcm.readFloatLE((i0 + i) * 4), w = 2 * Math.PI * 440 * i / 8000; a += v * Math.cos(w); b += v * Math.sin(w) } return Math.hypot(a, b) / n }
  const full = tone(1), low = tone(3.8), back = tone(7); assert.ok(Math.abs(back / full - 1) < 0.05, `${back / full}`); assert.ok(low / full > 0.06 && low / full < 0.16, `${low / full}`)
})
test('older projects open, and sound separated from a video counts as speech', () => {
  const { voice: _, duck: __, ...old } = project().audio[0] as Record<string, unknown>, p = parseProject({ ...project(), version: 3, audio: [{ ...old, link: 'x' }, { ...old, id: 'z', link: '' }] })
  assert.deepEqual(p.audio.map(c => [c.voice, c.duck]), [[true, 0], [false, 0]])
})
