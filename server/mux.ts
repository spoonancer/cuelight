/** The parts of making a video file that don't depend on where its frames are drawn. */
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { LayerOf, Project } from '../shared/schema.ts'
import { endOf } from '../shared/motion.ts'
import { silent } from '../shared/tracks.ts'
import { stretches } from '../shared/ramp.ts'
import { duckFormula, duckPoints, speech, spokenFiles, type Span } from '../shared/duck.ts'
import { voiceIn } from './voice.ts'
import { assetPath } from './env.ts'
import { tidied } from './tidy.ts'
import { run, type Encoder } from './ffmpeg.ts'

export type Job = { project: Project; from: number; to: number; quality: number; format: 'mp4' | 'prores'; transparent: boolean; encoder: Encoder; output: string }
export const countFrames = (job: Job) => Math.max(1, Math.round((job.to - job.from) * job.project.settings.fps))

/** The same three bands as the preview's filters in web/src/player.ts. */
const tone = (low: number, mid: number, high: number) => [...(low ? [`bass=g=${low}:f=120:t=s:w=1`] : []), ...(mid ? [`equalizer=f=1000:t=q:w=1:g=${mid}`] : []), ...(high ? [`treble=g=${high}:f=6000:t=s:w=1`] : [])]

/** Every sound on the timeline, mixed into one filter graph and then cut to the exported section. */
async function sound(p: Project, from: number, length: number) {
  const heard = new Map<string, Span[]>(await Promise.all(spokenFiles(p).map(async (id): Promise<[string, Span[]]> => [id, await voiceIn(assetPath(p, p.assets.find(a => a.id === id)!.file)).catch(() => [])])))
  const spans = heard.size ? speech(p, id => heard.get(id)) : []
  const clips = [
    ...p.audio.filter(c => !silent(p, c)).map(c => ({ ...c, speed: 1, bass: c.low, treble: c.high, low: duckPoints(c, spans) })),
    ...p.layers.filter((l): l is LayerOf<'video'> => l.type === 'video' && !l.hidden && !silent(p, l) && l.volume > 0)
      // A changing speed becomes short pieces that each keep one. Blending the joins hides them.
      .flatMap(l => stretches(l, l.trim, l.trim + endOf(p, l) - l.start, 0.25).map((s, i, all) => ({ assetId: l.assetId, start: l.start + s.from - l.trim, offset: s.file, duration: s.to - s.from, volume: l.volume, fadeIn: i ? 0.004 : 0, fadeOut: i < all.length - 1 ? 0.004 : 0, speed: s.speed, low: [] as ReturnType<typeof duckPoints>, bass: 0, mid: 0, treble: 0, clean: 0 }))),
  ].flatMap(c => { const a = p.assets.find(a => a.id === c.assetId); return a && (a.kind === 'audio' || a.hasAudio) && c.duration > 0 && c.start < from + length && c.start + c.duration > from ? [{ c, file: assetPath(p, a.file) }] : [] })
  if (!clips.length) return null
  const graph = clips.map(({ c }, i) => {
    const f = [`atrim=start=${c.offset}:duration=${c.duration * c.speed}`, 'asetpts=PTS-STARTPTS']
    for (let s = c.speed; Math.abs(s - 1) > 1e-6;) { const k = Math.min(2, Math.max(0.5, s)); f.push(`atempo=${k}`); s /= k }
    f.push('aresample=48000', 'aformat=channel_layouts=stereo', ...tidied(c.clean), ...tone(c.bass, c.mid, c.treble), `volume=${c.volume}`)
    // Short pieces, so the change in loudness is smooth.
    if (c.low.length) f.push('asetnsamples=n=256:p=0', `volume='${duckFormula(c.low)}':eval=frame`)
    if (c.fadeIn) f.push(`afade=t=in:d=${c.fadeIn}`)
    if (c.fadeOut) f.push(`afade=t=out:st=${Math.max(0, c.duration - c.fadeOut)}:d=${c.fadeOut}`)
    f.push(`adelay=${Math.round(c.start * 1000)}:all=1`)
    return `[${i + 1}:a]${f.join(',')}[a${i}]`
  })
  graph.push(`${clips.map((_, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,GAINalimiter=limit=0.97:level=0,apad,atrim=start=${from}:duration=${length},asetpts=PTS-STARTPTS[mix]`)
  return { files: clips.map(c => c.file), graph: graph.join(';\n') }
}
/** How loud a mix is, in LUFS. Null when there is next to nothing to hear. */
export async function loudnessOf(files: string[], graph: string, tmp: string) {
  const script = path.join(tmp, 'measure.txt'); await writeFile(script, `${graph.replace('GAIN', '')};\n[mix]ebur128=framelog=quiet[out]`)
  const r = await run(['-nostats', ...files.flatMap(f => ['-i', f]), '-filter_complex_script', script, '-map', '[out]', '-f', 'null', '-']), at = Number([...r.stderr.matchAll(/^\s*I:\s+(-?[\d.]+) LUFS/gm)].at(-1)?.[1])
  return r.code === 0 && Number.isFinite(at) && at > -65 ? at : null
}
/** A mix brought to the loudness the project asks for. Peaks that would then be too high are held back. */
async function level(p: Project, mix: { files: string[]; graph: string }, tmp: string) {
  const goal = p.settings.loudness, now = goal ? await loudnessOf(mix.files, mix.graph.replaceAll(/\[(\d+):a\]/g, (_, n) => `[${Number(n) - 1}:a]`), tmp) : null
  return mix.graph.replace('GAIN', now === null ? '' : `volume=${Math.min(24, goal - now).toFixed(2)}dB,`)
}

/**
 * Everything FFmpeg needs to turn frames arriving on its input into the finished file. With `ready` the frames are
 * already encoded, and only have to be put in the file.
 */
export async function fileArgs(job: Job, tmp: string, input: string[], ready = false) {
  const total = countFrames(job), length = total / job.project.settings.fps, mix = await sound(job.project, job.from, length), args = ['-v', 'error', '-y', ...input]
  for (const f of mix?.files ?? []) args.push('-i', f)
  if (mix) { const script = path.join(tmp, 'mix.txt'); await writeFile(script, await level(job.project, mix, tmp)); args.push('-filter_complex_script', script, '-map', '0:v', '-map', '[mix]') }
  const matrix = 'scale=out_color_matrix=bt709:out_range=tv'
  if (job.format === 'prores') args.push('-vf', `${matrix},format=${job.transparent ? 'yuva444p10le' : 'yuv422p10le'}`, '-c:v', 'prores_ks', '-profile:v', job.transparent ? '4' : '3', '-vendor', 'apl0', '-c:a', 'pcm_s16le')
  else args.push(...(ready ? ['-c:v', 'copy', '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0'] : ['-vf', `${matrix},format=yuv420p`, ...job.encoder.args]), '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart')
  return [...args, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-t', String(length), job.output]
}
