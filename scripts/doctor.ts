// Checks that this computer has what Cuelight needs.
import { encoders, FFMPEG, run } from '../server/ffmpeg.ts'

let bad = false
const line = (ok: boolean, s: string) => { console.log(`${ok ? 'OK  ' : 'FAIL'}  ${s}`); bad ||= !ok }
const [major, minor] = process.versions.node.split('.').map(Number)
line(major > 22 || (major === 22 && minor >= 18), `Node ${process.versions.node} (needs 22.18 or newer)`)
line(true, `${process.platform} ${process.arch}`)
const v = await run(['-version']).catch(e => ({ code: 1, stdout: Buffer.from(String(e.message)) }))
line(v.code === 0, `ffmpeg at ${FFMPEG}: ${v.stdout.toString().split('\n')[0]}`)
if (v.code === 0) { const list = await encoders(); line(list.length > 0, `Encoders that work here, best first: ${list.map(e => e.label).join(', ') || 'none'}`) }
await import('../server/env.ts').then(() => line(true, 'Frame drawing and fonts'), e => line(false, `Frame drawing: ${e.message}`))
process.exitCode = bad ? 1 : 0
