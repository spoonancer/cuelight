import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { createCanvas } from '@napi-rs/canvas'
import type { LayerOf } from '../shared/schema.ts'
import { isLive } from '../shared/motion.ts'
import { renderAt } from '../shared/render.ts'
import { canRead, NodeEnv, outputSize, readColors, VideoReader } from './env.ts'
import { FFMPEG } from './ffmpeg.ts'
import { setFolder } from './paths.ts'
import { countFrames, fileArgs, type Job } from './mux.ts'

export async function exportVideo(job: Job, progress: (done: number, total: number) => void) {
  const { project: p, from } = job, { fps } = p.settings
  const total = Math.max(1, Math.round((job.to - from) * fps))
  const { scale, W, H } = outputSize(p, job.quality)
  const env = new NodeEnv(p)
  await Promise.all([env.loadImages(scale), readColors(p)])
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'cuelight-'))
  const readers = new Map<string, VideoReader>()
  try {
    const args = await fileArgs(job, tmp, ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(fps), '-i', 'pipe:0'])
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
          const reader = r ?? new VideoReader(p, l, t, scale)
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
  setFolder((workerData.job as Job).project.id, workerData.folder)
  exportVideo(workerData.job as Job, (done, total) => port.postMessage({ done, total }))
    .then(() => port.postMessage({ ok: true }), e => port.postMessage({ error: String(e?.message ?? e) }))
}
