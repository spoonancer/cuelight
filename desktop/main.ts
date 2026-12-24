import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, Menu, nativeTheme, safeStorage, screen, session, shell, systemPreferences } from 'electron'
import * as update from './update.ts'
import * as recorder from './recorder.ts'

const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url))), ext = path.extname(fileURLToPath(import.meta.url)), exe = process.platform === 'win32' ? '.exe' : ''
const mac = process.platform === 'darwin', windows = process.platform === 'win32'
// Computers with two graphics cards would otherwise often choose the slower one.
app.commandLine.appendSwitch('force_high_performance_gpu')
let server: ChildProcess | null = null, win: BrowserWindow | null = null, port = 0, quitting = false, asking = false, leaving: (() => Promise<void> | void) | null = null

const folder = () => process.env.CUELIGHT_HOME ?? path.join(app.getPath('videos'), 'Cuelight')
const serverFile = (name: string) => path.join(HERE, 'server', name + ext)

const free = (p: number) => new Promise<number>(ok => { const s = net.createServer(); s.on('error', () => ok(0)); s.listen(p, '127.0.0.1', () => { const got = (s.address() as net.AddressInfo).port; s.close(() => ok(got)) }) })

/**
 * The ElevenLabs key is encrypted by the operating system: with a key held in the Keychain on a Mac,
 * and for this Windows account on Windows. The file is useless on another computer or account.
 */
const keyFile = () => path.join(app.getPath('userData'), 'elevenlabs.key')
const canProtect = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
let keyWork = Promise.resolve()
async function saveKey(key: string | null) {
  try {
    if (key === null) { await rm(keyFile(), { force: true }); return }
    if (!canProtect()) throw new Error('No protected storage')
    await mkdir(path.dirname(keyFile()), { recursive: true })
    await writeFile(keyFile() + '.tmp', safeStorage.encryptString(key), { mode: 0o600 }); await rename(keyFile() + '.tmp', keyFile())
    server?.send({ keySaved: true })
  } catch { await rm(keyFile() + '.tmp', { force: true }).catch(() => {}); if (key !== null) server?.send({ keySaved: false }) }
}
/** Sent over a private channel, since command lines and environment variables can be read by other programs. */
async function sendKey() {
  const data = await readFile(keyFile()).catch(() => null)
  if (!data) return
  try { if (canProtect()) server?.send({ key: safeStorage.decryptString(data) }) } catch { /* it was saved by another account, so it has to be added again */ }
}

/** The Dock or taskbar icon wears the chosen theme while Cuelight is open. */
let theme = 'system'
function wear() {
  const name = theme === 'system' ? nativeTheme.shouldUseDarkColors ? 'graphite' : 'light' : theme, file = path.join(HERE, 'desktop', 'icons', name + '.png')
  if (!/^[a-z]+$/.test(name) || !existsSync(file)) return
  if (mac) app.dock?.setIcon(file); else win?.setIcon(file)
  if (windows) win?.setTitleBarOverlay(buttons(name))
}
/** Minimize, maximize and close on Windows sit on top of the app's own top row, so only their symbols need a color. */
const buttons = (name: string) => ({ color: '#00000000', symbolColor: name === 'light' ? '#23283a' : '#edf0f4', height: 48 })
nativeTheme.on('updated', wear)

/** Things the editor asks for that need the system: its folder window, and its Trash or Recycle Bin. */
async function answer(what: string, target: string): Promise<unknown> {
  if (what === 'open') { const u = new URL(target); return u.protocol === 'https:' && /(^|\.)(openai|chatgpt)\.com$/.test(u.hostname) ? shell.openExternal(u.href).then(() => true, () => false) : false }
  if (what === 'attention') { if (win && !win.isFocused() && ![...pops].some(w => w.isFocused())) { if (mac) app.dock?.bounce('informational'); else win.flashFrame(true) } return true }
  if (what === 'sources') return recorder.sources(win)
  if (what === 'screen-settings') return recorder.screenSettings()
  if (what === 'record') return recorder.start(target, origin(), win).then(ok => { if (ok) pops.forEach(w => w.hide()); return ok }).catch(() => false)
  if (what === 'recorded') { pops.forEach(w => w.showInactive()); return recorder.stop(win) }
  if (what === 'menu') { if (win) Menu.getApplicationMenu()?.popup({ window: win, x: 8, y: 46 }); return true }
  if (what === 'film') return openFilm(target)
  if (what === 'film-over') { closeFilm(target); return true }
  if (what === 'theme') { theme = target; wear(); return true }
  if (what === 'update') { if (target === 'install') { if (update.ready()) { leaving = update.install; app.quit() } } else if (target === 'back') void update.goBack(); else void update.check(target === 'betas' ? true : target === 'finished' ? false : undefined); return true }
  if (what === 'trash') return shell.trashItem(target).then(() => true, () => false)
  const o = { defaultPath: target, properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[], buttonLabel: 'Choose' }
  const r = win ? await dialog.showOpenDialog(win, o) : await dialog.showOpenDialog(o)
  return r.canceled ? null : r.filePaths[0]
}
async function startServer() {
  // The usual port lets the separate Claude app find the editor too.
  port = await free(Number(process.env.CUELIGHT_PORT ?? 4747)) || await free(0)
  const home = folder(), bin = (n: string) => { const f = path.join(HERE, 'bin', n + exe); return existsSync(f) ? f : undefined }
  await Promise.all(['Projects', 'Exports'].map(d => mkdir(path.join(home, d), { recursive: true })))
  const engine = path.join(HERE, 'bin', 'codex', 'bin', 'codex' + exe)
  const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1', CUELIGHT_DESKTOP: '1', CUELIGHT_PORT: String(port), CUELIGHT_PROJECTS: path.join(home, 'Projects'), CUELIGHT_EXPORTS: path.join(home, 'Exports'), CUELIGHT_SETTINGS: path.join(app.getPath('userData'), 'settings.json'), CUELIGHT_CLAUDE_HOME: path.join(app.getPath('userData'), 'claude-code'), CUELIGHT_CLAUDE_SOURCE: path.join(HERE, 'bin', 'claude.json'), CUELIGHT_CHATGPT_HOME: path.join(app.getPath('userData'), 'chatgpt') }
  if (existsSync(engine)) env.CUELIGHT_CODEX = engine
  const ffmpeg = bin('ffmpeg')
  if (ffmpeg) env.CUELIGHT_FFMPEG = ffmpeg
  const child = server = spawn(process.execPath, [serverFile('index')], { env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true })
  let err = ''
  child.stderr!.on('data', d => { err = (err + d).slice(-3000); process.stderr.write(d) })
  await new Promise<void>((ok, no) => { child.once('message', () => ok()); child.once('error', no); child.once('exit', () => no(new Error(err || 'The editor stopped while starting.'))) })
  child.on('message', (m: { saveKey?: string | null; ask?: number; what?: string; path?: string }) => {
    if (m && 'saveKey' in m) keyWork = keyWork.then(() => saveKey(m.saveKey ?? null))
    if (m?.ask && m.path) void answer(m.what ?? '', m.path).then(value => { if (child.connected) child.send({ answer: m.ask, value }) })
  })
  void sendKey()
  update.listen(u => { if (child.connected) child.send({ update: u }) })
  child.on('exit', () => {
    if (quitting || server !== child) return
    const pick = dialog.showMessageBoxSync({ type: 'error', message: 'Cuelight stopped working', detail: `Your project was saved after your last edit.\n\n${err.trim().split('\n').slice(-3).join('\n')}`, buttons: ['Restart', 'Quit'] })
    if (pick === 0) { app.relaunch(); app.exit() } else app.quit()
  })
}
const origin = () => `http://localhost:${port}`

/** The frames in a window hold plugins. They never go anywhere: an address they open could carry something out. */
function sealed(w: BrowserWindow) { w.webContents.on('will-frame-navigate', e => { if (!e.isMainFrame && !/^about:(srcdoc|blank)$/.test(e.url)) e.preventDefault() }) }

/** The hidden windows that draw exports, and pictures with 3D in them. They never sleep, even with every other window closed or covered. */
const films = new Map<string, BrowserWindow>()
async function openFilm(id: string) {
  const w = new BrowserWindow({ show: false, width: 320, height: 200, skipTaskbar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  films.set(id, w)
  w.webContents.on('will-navigate', e => e.preventDefault()); sealed(w)
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('render-process-gone', () => closeFilm(id))
  return w.loadURL(`${origin()}/#film=${encodeURIComponent(id)}`).then(() => true, () => false)
}
function closeFilm(id: string) { const w = films.get(id); films.delete(id); if (w && !w.isDestroyed()) w.destroy() }

/** Windows that hold panels the person popped out of the main one. They share its page, and close with it. */
const pops = new Set<BrowserWindow>()
const POPOUT = () => origin() + '/popout.html'
function adopt(w: BrowserWindow) {
  pops.add(w); w.on('closed', () => pops.delete(w))
  w.webContents.on('will-navigate', (e, url) => { if (url !== POPOUT()) e.preventDefault() }); sealed(w)
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // The screen it was on last time may be gone.
  const b = w.getBounds(), a = screen.getDisplayMatching(b).workArea
  if (b.x + b.width < a.x + 80 || b.x > a.x + a.width - 80 || b.y < a.y - 4 || b.y > a.y + a.height - 60 || b.width > a.width || b.height > a.height) { const width = Math.min(b.width, a.width), height = Math.min(b.height, a.height); w.setBounds({ width, height, x: Math.round(a.x + (a.width - width) / 2), y: Math.round(a.y + (a.height - height) / 2) }) }
}
function openWindow() {
  win = new BrowserWindow({ width: 1480, height: 920, minWidth: 940, minHeight: 620, show: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#212123' : '#dfe2ea', title: 'Cuelight', ...(windows ? { titleBarStyle: 'hidden' as const, titleBarOverlay: buttons(nativeTheme.shouldUseDarkColors ? 'graphite' : 'light') } : {}), webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  win.once('ready-to-show', () => win?.show())
  win.on('closed', () => { win = null; for (const w of pops) w.destroy(); if (recorder.recording()) recorder.stop(null); if (films.size) app.quit() })
  win.webContents.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin()) e.preventDefault() }); sealed(win)
  win.webContents.on('did-create-window', adopt)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === POPOUT()) return { action: 'allow', overrideBrowserWindowOptions: { minWidth: 240, minHeight: 160, autoHideMenuBar: true, title: 'Cuelight', backgroundColor: nativeTheme.shouldUseDarkColors ? '#212123' : '#dfe2ea', fullscreenable: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } } }
    if (url.startsWith('https://')) void shell.openExternal(url); return { action: 'deny' }
  })
  wear()
  void win.loadURL(origin())
}

/** Undo in a text box undoes typing; anywhere else it undoes the last edit to the video. */
const history = (which: 'undo' | 'redo') => async () => {
  const over = [...pops].find(w => w.isFocused()), wc = (over ?? win)?.webContents
  if (!wc) return
  const typing = await wc.executeJavaScript(`!!document.activeElement?.matches('textarea,input:not([type=checkbox],[type=color],[type=range],[type=radio])')`)
  if (typing) wc[which](); else void win?.webContents.executeJavaScript(`void window.cuelight?.${which}()`)
}
function menu() {
  const show = (kind: string) => () => void fetch(`http://127.0.0.1:${port}/api/folders/show`, { method: 'POST', body: JSON.stringify({ kind }) }).catch(() => {})
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    { label: 'File', submenu: [{ label: 'Projects…', accelerator: 'CmdOrCtrl+O', click: () => void win?.webContents.executeJavaScript('void window.cuelight?.openProjects()') }, { type: 'separator' }, { label: 'Show Projects Folder', click: show('projects') }, { label: 'Show Exports Folder', click: show('exports') }, { type: 'separator' }, { label: 'Record Screen…', click: () => void win?.webContents.executeJavaScript('void window.cuelight?.record()') }, { type: 'separator' }, { label: 'Check for Updates…', click: () => { void win?.webContents.executeJavaScript("void window.cuelight?.openSettings('updates')"); void update.check() } }, { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => void win?.webContents.executeJavaScript('void window.cuelight?.openSettings()') }, { type: 'separator' }, mac ? { role: 'close' } : { role: 'quit' }] },
    { label: 'Edit', submenu: [{ label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: history('undo') }, { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: history('redo') }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
    { role: 'windowMenu' },
  ]))
}

if (process.env.CUELIGHT_HOME) app.setPath('userData', path.join(process.env.CUELIGHT_HOME, 'app'))
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus() })
  app.on('activate', () => { if (win && !recorder.recording()) { if (win.isMinimized()) win.restore(); win.show() } })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', e => {
    if (quitting) return
    e.preventDefault()
    if (asking) return
    asking = true
    void (async () => {
      const s = await fetch(`http://127.0.0.1:${port}/api/state`).then(r => r.json()).catch(() => null) as { exporting?: { status: string }; working?: boolean } | null
      if (s?.exporting?.status === 'running') {
        const { response } = await dialog.showMessageBox({ type: 'question', message: 'An export is still running', detail: 'Quitting now cancels it.', buttons: ['Keep exporting', 'Quit'], defaultId: 0, cancelId: 0 })
        if (response === 0) { leaving = null; if (!win) openWindow(); return }
      }
      if (s?.working) {
        const { response } = await dialog.showMessageBox({ type: 'question', message: 'The assistant is still working', detail: 'Quitting now stops it. What it has done so far is saved.', buttons: ['Keep working', 'Quit'], defaultId: 0, cancelId: 0 })
        if (response === 0) { leaving = null; if (!win) openWindow(); return }
      }
      quitting = true
      // Letting go of the server makes it finish saving and close by itself.
      if (server?.connected) await new Promise<void>(ok => { const t = setTimeout(() => { server?.kill(); ok() }, 4000); server!.once('exit', () => { clearTimeout(t); ok() }); server!.disconnect() })
      if (leaving) await leaving(); else app.quit()
    })().finally(() => { asking = false })
  })
  // Not awaited here: Electron only becomes ready once this file has finished loading.
  void app.whenReady().then(ready)
}

async function ready() {
  session.defaultSession.setPermissionRequestHandler((wc, permission, ok, d) => {
    const mine = new URL(d.requestingUrl || wc.getURL()).origin === origin()
    if (mine && permission === 'display-capture') return ok(true)
    // The copy buttons. Writing only: reading what was copied stays off, and so do plugins' frames.
    if (mine && d.isMainFrame && permission === 'clipboard-sanitized-write') return ok(true)
    if (!mine || permission !== 'media' || ('mediaTypes' in d && d.mediaTypes?.includes('video'))) return ok(permission === 'fullscreen' && mine)
    if (mac) void systemPreferences.askForMediaAccess('microphone').then(ok); else ok(true)
  })
  if (mac) recorder.hidePointer(path.join(HERE, 'desktop', 'pointer.node'))
  recorder.serveCapture(origin)
  menu()
  try { await startServer(); openWindow() }
  catch (e) { dialog.showErrorBox('Cuelight could not start', (e as Error).message); quitting = true; app.exit(1) }
}
