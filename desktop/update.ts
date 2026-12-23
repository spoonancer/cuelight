import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { app, shell } from 'electron'
import updater from 'electron-updater'
import { newer, readFeed, type Update } from '../shared/update.ts'

/**
 * Updates come from the newest release on GitHub. Windows installs them by itself when Cuelight closes.
 * macOS only lets apps signed with a paid Apple developer certificate do that, so there the new version
 * is downloaded and checked, and the person drags it into Applications.
 */
const FEED = 'https://github.com/spoonancer/cuelight/releases/latest/download/'
// Tests may point at a stand-in on this computer, and nowhere else.
const local = process.env.CUELIGHT_UPDATES
const feed = local && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(local) ? local : FEED
const mac = process.platform === 'darwin'

let tell: (u: Update) => void = () => {}, file = '', hooked = false
let now: Update = { current: app.getVersion(), state: 'idle', version: '', percent: 0, detail: '', manual: mac }
const set = (patch: Partial<Update>) => { now = { ...now, ...patch }; tell(now) }
export const listen = (f: (u: Update) => void) => { tell = f; f(now) }

export async function check() {
  if (!app.isPackaged || now.state === 'checking' || now.state === 'loading' || now.state === 'ready') return
  set({ state: 'checking', detail: '' })
  try { await (mac ? onMac() : onWindows()) }
  catch (e) { console.error(`Update: ${(e as Error).message}`); set({ state: 'failed', detail: 'Could not get the update. Check your internet connection and try again.' }) }
}

async function onWindows() {
  const u = updater.autoUpdater
  if (!hooked) {
    hooked = true
    u.setFeedURL({ provider: 'generic', url: feed }); u.logger = null; u.disableDifferentialDownload = true
    u.on('download-progress', p => { const percent = Math.floor(p.percent); if (percent !== now.percent) set({ percent }) })
    u.on('error', () => {})
  }
  u.autoDownload = false; u.autoInstallOnAppQuit = true
  const found = (await u.checkForUpdates())?.updateInfo.version ?? ''
  if (!newer(found, now.current)) return set({ state: 'latest' })
  set({ state: 'loading', version: found, percent: 0 })
  await u.downloadUpdate(); set({ state: 'ready' })
}

const digest = async (f: string) => { const h = createHash('sha512'); for await (const d of createReadStream(f)) h.update(d); return h.digest('base64') }
async function onMac() {
  const r = await fetch(feed + 'latest-mac.yml', { signal: AbortSignal.timeout(20000) })
  // Nothing has been published yet.
  if (r.status === 404) return set({ state: 'latest' })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const { version, files } = readFeed(await r.text()), want = files.find(f => f.name.endsWith(`-${process.arch}.dmg`))
  if (!newer(version, now.current)) return set({ state: 'latest' })
  if (!want) throw new Error('This release has no Mac installer.')
  set({ state: 'loading', version, percent: 0 })
  const dir = path.join(app.getPath('userData'), 'updates'), to = path.join(dir, want.name), part = to + '.part'
  await mkdir(dir, { recursive: true })
  for (const f of await readdir(dir)) if (f.startsWith('Cuelight-') && f !== want.name) await rm(path.join(dir, f), { force: true })
  if ((await stat(to).catch(() => null))?.size !== want.size || await digest(to) !== want.sha512) {
    const quiet = new AbortController(), wait = () => setTimeout(() => quiet.abort(), 45000)
    let timer = wait()
    const d = await fetch(feed + want.name, { signal: quiet.signal })
    if (!d.ok || !d.body) throw new Error(`HTTP ${d.status}`)
    const out = await open(part, 'w')
    let got = 0
    try { for await (const c of d.body as unknown as AsyncIterable<Uint8Array>) { clearTimeout(timer); timer = wait(); got += c.length; if (got > want.size) break; await out.writeFile(c); const percent = Math.floor(got / want.size * 100); if (percent !== now.percent) set({ percent }) } }
    finally { clearTimeout(timer); await out.close() }
    if (got !== want.size || await digest(part) !== want.sha512) { await rm(part, { force: true }); throw new Error('The download did not match the published file.') }
    await rename(part, to)
  }
  file = to; set({ state: 'ready' })
}

export const ready = () => now.state === 'ready'
/** The last step, once everything is saved and the editor has closed. */
export async function install() {
  if (!mac) return updater.autoUpdater.quitAndInstall(false, true)
  const problem = await shell.openPath(file)
  if (problem) console.error(`Update: ${problem}`)
  app.quit()
}
