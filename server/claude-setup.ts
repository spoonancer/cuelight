import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs'
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'

/**
 * Anthropic's terms don't let apps like this one hand out Claude Code themselves, so the installers leave it out.
 * It is downloaded once from Anthropic's own npm package, checked against the fingerprint of the exact version
 * Cuelight was tested with, and never changed.
 */
type Source = { version: string; url: string; integrity: string }
const exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
function source(): Source | null { try { return JSON.parse(readFileSync(process.env.CUELIGHT_CLAUDE_SOURCE!, 'utf8')) } catch { return null } }
export function installedClaude() {
  const s = source(), f = s && process.env.CUELIGHT_CLAUDE_HOME && path.join(process.env.CUELIGHT_CLAUDE_HOME, s.version, exe)
  return f && existsSync(f) ? f : null
}

/** Copies one file out of a tar archive. */
export async function untar(chunks: AsyncIterable<Buffer>, name: string, to: string) {
  const out = await open(to, 'w', 0o755)
  let held: Buffer = Buffer.alloc(0), left = 0, pad = 0, taking = false, found = false
  try {
    for await (const c of chunks) {
      held = held.length ? Buffer.concat([held, c]) : c
      while (held.length) {
        if (left) { const n = Math.min(left, held.length); if (taking) await out.writeFile(held.subarray(0, n)); held = held.subarray(n); left -= n; if (!left && taking) { taking = false; found = true } continue }
        if (pad) { const n = Math.min(pad, held.length); held = held.subarray(n); pad -= n; continue }
        if (held.length < 512) break
        const h = held.subarray(0, 512), text = (a: number, b: number) => h.toString('latin1', a, b).split('\0')[0].trim()
        held = held.subarray(512); left = parseInt(text(124, 136), 8) || 0; pad = (512 - left % 512) % 512
        taking = !found && text(0, 100) === name && (h[156] === 48 || h[156] === 0)
      }
    }
  } finally { await out.close() }
  if (!found) throw new Error('The download did not contain Claude Code.')
}

export async function installClaude(progress: (percent: number) => void) {
  const s = source(), home = process.env.CUELIGHT_CLAUDE_HOME
  if (!s || !home) throw new Error('This copy of Cuelight cannot set up Claude Code. Reinstall Cuelight.')
  const dir = path.join(home, s.version), pack = path.join(home, 'download.tgz'), part = path.join(dir, exe + '.part')
  await mkdir(dir, { recursive: true })
  // A connection that goes quiet for this long is not coming back.
  const quiet = new AbortController(), wait = () => setTimeout(() => quiet.abort(), 45000), lost = 'Claude Code could not be downloaded. Check your internet connection and try again.'
  let timer = wait()
  try {
    const r = await fetch(s.url, { signal: quiet.signal }).catch(() => null)
    if (!r?.ok || !r.body) throw new Error(lost)
    const size = Number(r.headers.get('content-length')) || 0, hash = createHash('sha512')
    let got = 0, last = -1
    await pipeline(r.body as unknown as AsyncIterable<Uint8Array>, async function* (from) { for await (const c of from) { clearTimeout(timer); timer = wait(); hash.update(c); got += c.length; const p = size ? Math.min(99, Math.floor(got / size * 100)) : 0; if (p !== last) progress(last = p); yield c } }, createWriteStream(pack)).catch(() => { throw new Error(lost) })
    clearTimeout(timer)
    if ('sha512-' + hash.digest('base64') !== s.integrity) throw new Error('The download did not match the original Claude Code, so it was not used. Try again.')
    await untar(createReadStream(pack).pipe(createGunzip()), `package/${exe}`, part)
    await rename(part, path.join(dir, exe))
    // Copies from before an update are no longer used.
    for (const d of await readdir(home)) if (/^\d+\.\d+\.\d+$/.test(d) && d !== s.version) await rm(path.join(home, d), { recursive: true, force: true }).catch(() => {})
  } finally { clearTimeout(timer); await rm(pack, { force: true }); await rm(part, { force: true }) }
}
