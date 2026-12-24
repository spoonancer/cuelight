import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { app, shell } from 'electron'
import updater from 'electron-updater'
import { isBeta, newer, readFeed, tagsIn, type Update } from '../shared/update.ts'

/**
 * Updates come from the newest finished release on GitHub, or the newest of all for people who want test versions. Windows installs them by itself when Cuelight closes.
 * macOS only lets apps signed with a paid Apple developer certificate do that, so there the new version
 * is downloaded and checked, and the person drags it into Applications.
 */
const REPO = 'https://github.com/spoonancer/cuelight/releases/', FEED = 'https://github.com/spoonancer/cuelight/releases.atom'
// Tests may point at a stand-in on this computer, and nowhere else.
const local = process.env.CUELIGHT_UPDATES
const test = local && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(local) ? local : ''
const mac = process.platform === 'darwin'
let feed = ''
/** GitHub answered, but not with what was asked for. That isn't the person's connection. */
class Busy extends Error {}
const ask = async (url: string, method = 'GET') => { const r = await fetch(url, { method, headers: { 'User-Agent': 'Cuelight' }, signal: AbortSignal.timeout(20000) }); if (!r.ok && r.status !== 404) throw new Busy(`HTTP ${r.status}`); return r }
async function chooseFeed(betas: boolean) {
  feed = test || `${REPO}latest/download/`
  if (!betas) return
  // The feed, and not GitHub's API: that only answers 60 times an hour for everyone who shares an internet address.
  const r = await ask(test ? `${test}releases.atom` : FEED); if (!r.ok) throw new Busy(`HTTP ${r.status}`)
  for (const tag of tagsIn(await r.text()).slice(0, 5)) {
    const from = test ? `${test}${tag}/` : `${REPO}download/${tag}/`
    // A release that is still being put together, or has nothing for this system, is passed over.
    if ((await ask(from + (mac ? 'latest-mac.yml' : 'latest.yml'), 'HEAD')).ok) { feed = from; return }
  }
}

let tell: (u: Update) => void = () => {}, file = '', hooked = false
let now: Update = { current: app.getVersion(), state: 'idle', version: '', percent: 0, detail: '', manual: mac, back: false }
const set = (patch: Partial<Update>) => { now = { ...now, ...patch }; tell(now) }
export const listen = (f: (u: Update) => void) => { tell = f; f(now) }

let wantsBetas = false
/** Leaves a downloaded version alone, so closing the app doesn't install it. */
function forget() { if (!mac) updater.autoUpdater.autoInstallOnAppQuit = false; set({ state: 'idle', version: '' }) }
/** betas: whether to offer test versions. Unless the person chose, only a test version does. */
export async function check(betas = isBeta(now.current)) {
  wantsBetas = betas
  // Someone who changed their mind shouldn't get the version that is waiting.
  if (now.state === 'ready' && (betas ? now.back : isBeta(now.version))) forget()
  await look(betas, false)
}
/** Gets the latest finished version, even though it is older than this test version. */
export async function goBack() {
  wantsBetas = false
  if (now.state === 'ready' && !now.back) forget()
  await look(false, true)
}
/** Whether to take a version: a newer one, or, when going back, any finished one but this. */
const wanted = (v: string, back: boolean) => back ? newer(v, '0.0.0') && !isBeta(v) && v !== now.current : newer(v, now.current)
async function look(betas: boolean, back: boolean) {
  if (!app.isPackaged || now.state === 'checking' || now.state === 'loading' || now.state === 'ready') return
  set({ state: 'checking', detail: '', back })
  try { await chooseFeed(betas); await (mac ? onMac(back) : onWindows(back)); if (ready() && isBeta(now.version) && !wantsBetas) forget() }
  catch (e) { console.error(`Update: ${(e as Error).message}`); set({ state: 'failed', detail: e instanceof Busy ? 'GitHub could not be asked for updates right now. Try again in a few minutes.' : 'Could not get the update. Check your internet connection and try again.' }) }
}

async function onWindows(back: boolean) {
  const u = updater.autoUpdater
  if (!hooked) {
    hooked = true
    u.logger = null; u.disableDifferentialDownload = true
    u.on('download-progress', p => { const percent = Math.floor(p.percent); if (percent !== now.percent) set({ percent }) })
    u.on('error', () => {})
  }
  u.setFeedURL({ provider: 'generic', url: feed }); u.autoDownload = false; u.autoInstallOnAppQuit = !back; u.allowDowngrade = back
  const found = (await u.checkForUpdates())?.updateInfo.version ?? ''
  if (!wanted(found, back)) return set({ state: 'latest' })
  set({ state: 'loading', version: found, percent: 0 })
  await u.downloadUpdate(); set({ state: 'ready' })
}

const digest = async (f: string) => { const h = createHash('sha512'); for await (const d of createReadStream(f)) h.update(d); return h.digest('base64') }
async function onMac(back: boolean) {
  const r = await ask(feed + 'latest-mac.yml')
  // Nothing has been published yet.
  if (r.status === 404) return set({ state: 'latest' })
  const { version, files } = readFeed(await r.text()), want = files.find(f => f.name.endsWith(`-${process.arch}.dmg`))
  if (!wanted(version, back)) return set({ state: 'latest' })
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
