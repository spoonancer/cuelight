import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { createCanvas } from '@napi-rs/canvas'
import type { LayerOf, Project } from '../shared/schema.ts'
import { endOf, isLive } from '../shared/motion.ts'
import { renderAt } from '../shared/render.ts'
import { assetPath, canRead, NodeEnv, VideoReader } from './env.ts'
import { FFMPEG, type Encoder } from './ffmpeg.ts'

export type Job = { project: Project; from: number; to: number; height: number; format: 'mp4' | 'prores'; transparent: boolean; encoder: Encoder; output: string }

/** Every sound on the timeline, mixed into one filter graph and then cut to the exported section. */
function sound(p: Project, from: number, length: number) {
  const clips = [
    ...p.audio.map(c => ({ ...c, speed: 1 })),
    ...p.layers.filter((l): l is LayerOf<'video'> => l.type === 'video' && !l.hidden && l.volume > 0)
      .map(l => ({ assetId: l.assetId, start: l.start, offset: l.trim * l.speed, duration: endOf(p, l) - l.start, volume: l.volume, fadeIn: 0, fadeOut: 0, speed: l.speed })),
  ].flatMap(c => { const a = p.assets.find(a => a.id === c.assetId); return a && (a.kind === 'audio' || a.hasAudio) && c.duration > 0 && c.start < from + length && c.start + c.duration > from ? [{ c, file: assetPath(p, a.file) }] : [] })
  if (!clips.length) return null
  const graph = clips.map(({ c }, i) => {
    const f = [`atrim=start=${c.offset}:duration=${c.duration * c.speed}`, 'asetpts=PTS-STARTPTS']
    for (let s = c.speed; Math.abs(s - 1) > 1e-6;) { const k = Math.min(2, Math.max(0.5, s)); f.push(`atempo=${k}`); s /= k }
    f.push('aresample=48000', 'aformat=channel_layouts=stereo', `volume=${c.volume}`)
    if (c.fadeIn) f.push(`afade=t=in:d=${c.fadeIn}`)
    if (c.fadeOut) f.push(`afade=t=out:st=${Math.max(0, c.duration - c.fadeOut)}:d=${c.fadeOut}`)
    f.push(`adelay=${Math.round(c.start * 1000)}:all=1`)
    return `[${i + 1}:a]${f.join(',')}[a${i}]`
  })
  graph.push(`${clips.map((_, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,alimiter=limit=0.97:level=0,apad,atrim=start=${from}:duration=${length},asetpts=PTS-STARTPTS[mix]`)
  return { files: clips.map(c => c.file), graph: graph.join(';\n') }
}

export async function exportVideo(job: Job, progress: (done: number, total: number) => void) {
  const { project: p, from } = job, { fps } = p.settings
  const total = Math.max(1, Math.round((job.to - from) * fps))
  const scale = job.height / p.settings.height, W = Math.round(p.settings.width * scale / 2) * 2, H = Math.round(job.height / 2) * 2
  const env = new NodeEnv(p)
  await env.loadImages()
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'cuelight-'))
  const readers = new Map<string, VideoReader>()
  try {
    const mix = sound(p, from, total / fps)
    const args = ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(fps), '-i', 'pipe:0']
    for (const f of mix?.files ?? []) args.push('-i', f)
    if (mix) { const script = path.join(tmp, 'mix.txt'); await writeFile(script, mix.graph); args.push('-filter_complex_script', script, '-map', '0:v', '-map', '[mix]') }
    const matrix = 'scale=out_color_matrix=bt709:out_range=tv'
    if (job.format === 'prores') args.push('-vf', `${matrix},format=${job.transparent ? 'yuva444p10le' : 'yuv422p10le'}`, '-c:v', 'prores_ks', '-profile:v', job.transparent ? '4' : '3', '-vendor', 'apl0', '-c:a', 'pcm_s16le')
    else args.push('-vf', `${matrix},format=yuv420p`, ...job.encoder.args, '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart')
    args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-t', String(total / fps), job.output)
    const ff = spawn(FFMPEG, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
    let err = ''
    ff.stderr.on('data', d => { err = (err + d).slice(-4000) })
    const closed = new Promise<number>((res, rej) => { ff.on('error', rej); ff.on('close', c => res(c ?? 1)) })
    closed.catch(() => {})
    let dead = false
    void closed.finally(() => { dead = true }).catch(() => {})
    ff.stdin.on('error', () => { dead = true })

    const canvas = createCanvas(W, H), ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
    const videos = p.layers.filter((l): l is LayerOf<'video'> => l.type === 'video' && canRead(p, l))
    for (let i = 0; i < total && !dead; i++) {
      const t = from + i / fps
      for (const l of videos) {
        const r = readers.get(l.id)
        if (isLive(p, l, t)) {
          const reader = r ?? new VideoReader(p, l, t)
          readers.set(l.id, reader); env.setFrame(l.id, await reader.next())
        } else if (r) { r.close(); readers.delete(l.id) }
      }
      renderAt(ctx, env, p, t, scale, job.transparent)
      // getImageData un-premultiplies, which only matters when there is transparency.
      const raw = job.transparent ? Buffer.from(canvas.getContext('2d').getImageData(0, 0, W, H).data) : Buffer.from(canvas.data())
      if (!ff.stdin.write(raw) && !dead) await Promise.race([once(ff.stdin, 'drain').catch(() => {}), closed])
      if (i % 10 === 0) progress(i, total)
    }
    if (!dead) ff.stdin.end()
    const code = await closed
    if (code !== 0) throw new Error(`Encoding stopped early. ${err.trim().split('\n').slice(-3).join(' ')}`)
    progress(total, total)
  } finally {
    for (const r of readers.values()) r.close()
    await rm(tmp, { recursive: true, force: true })
  }
}

if (parentPort && workerData?.job) {
  const port = parentPort
  exportVideo(workerData.job as Job, (done, total) => port.postMessage({ done, total }))
    .then(() => port.postMessage({ ok: true }), e => port.postMessage({ error: String(e?.message ?? e) }))
}
