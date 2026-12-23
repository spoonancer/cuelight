import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'

let bundled: string | null = null
try { bundled = createRequire(import.meta.url)('ffmpeg-static') as string | null } catch { /* the installed app sets CUELIGHT_FFMPEG */ }
export const FFMPEG = process.env.CUELIGHT_FFMPEG ?? bundled ?? 'ffmpeg'

export function run(args: string[], timeout = 0): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ['-hide_banner', '-nostdin', ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let err = ''
    const timer = timeout ? setTimeout(() => child.kill(), timeout) : undefined
    child.stdout.on('data', d => out.push(d))
    child.stderr.on('data', d => { err = (err + d).slice(-20000) })
    child.on('error', reject)
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? 1, stdout: Buffer.concat(out), stderr: err }) })
  })
}

export async function probe(file: string) {
  const { stderr } = await run(['-i', file])
  const d = stderr.match(/Duration: (\d+):(\d+):([\d.]+)/)
  const video = stderr.split('\n').find(l => /Stream .*Video:/.test(l) && !/attached pic/.test(l))
  const size = video?.match(/, (\d{2,5})x(\d{2,5})/)
  return {
    width: size ? +size[1] : 0, height: size ? +size[2] : 0, hdr: /arib-std-b67|smpte2084/.test(video ?? ''),
    /** Whether the file says how its colors are stored. Many don't. */
    tagged: /\b(bt709|bt470bg|smpte170m|bt2020nc|bt2020c|smpte240m|fcc|gbr)\b/.test(video ?? ''),
    older: older(video ?? ''),
    duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : undefined,
    fps: Number(video?.match(/([\d.]+) fps/)?.[1]) || undefined,
    hasVideo: !!video, hasAudio: /Stream .*Audio:/.test(stderr),
  }
}

/** Whether a video says its colors are stored the older, standard-definition way, as some phones do even in 4K. */
export const older = (video: string) => /\byuv420p\((?:[^)]*, )?(?:smpte170m|bt470bg)\b/.test(video)

/** Turns the wide brightness range of phone and camera footage into the ordinary one, which would otherwise look gray. */
export const FROM_HDR = 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:desat=0,zscale=t=bt709:m=bt709:r=tv'

/** High-definition video that doesn't say how its colors are stored uses the high-definition way. FFmpeg would assume the older one, and shift them. */
export const guess = (v: { width: number; height: number; tagged: boolean }) => !v.tagged && Math.min(v.width, v.height) >= 720 ? ['setparams=colorspace=bt709'] : []

export type Encoder = { id: string; label: string; args: string[] }
const ENCODERS: Encoder[] = [
  { id: 'h264_nvenc', label: 'NVIDIA NVENC', args: ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '0'] },
  { id: 'h264_videotoolbox', label: 'Apple VideoToolbox', args: ['-c:v', 'h264_videotoolbox', '-q:v', '68', '-allow_sw', '1'] },
  { id: 'libx264', label: 'x264 (processor)', args: ['-c:v', 'libx264', '-preset', 'fast', '-crf', '17'] },
]
let found: Promise<Encoder[]> | undefined
/** Tries a tiny encode with each one, because an encoder being listed doesn't mean this computer has the hardware. */
export const encoders = () => found ??= Promise.all(ENCODERS.map(async e => {
  const r = await run(['-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=0.2', ...e.args, '-pix_fmt', 'yuv420p', '-f', 'null', '-'], 15000).catch(() => null)
  return r?.code === 0 ? e : null
})).then(list => list.filter(e => e !== null))

/** Graphics cards only make this kind of file up to 4096 pixels across. The processor can go further. */
export const fits = (e: Encoder, w: number, h: number) => e.id === 'libx264' || Math.max(w, h) <= 4096

export const stop = (c: ChildProcess) => { try { c.stdin?.destroy(); c.kill() } catch { /* already gone */ } }
