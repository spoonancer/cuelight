/**
 * Everything a screen recording needs from the system: what can be recorded, a small bar to control it, and what the
 * mouse did. On a Mac the picture is taken without the pointer, so the editor can draw its own and every move stays editable.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { app, BrowserWindow, desktopCapturer, globalShortcut, screen, session, shell, systemPreferences } from 'electron'

const mac = process.platform === 'darwin'
type Area = { t: number; x: number; y: number; w: number; h: number }
let chosen = '', bar: BrowserWindow | null = null, timer: NodeJS.Timeout | undefined, helper: ChildProcess | null = null
let mouse: [number, number, number, number][] = [], areas: Area[] = [], pressed = 0

/** Whether the real pointer can be kept out of the picture. Where it can't, a second one is never drawn on top. */
let clean = false
export function hidePointer(file: string) { try { createRequire(import.meta.url)(file); clean = true } catch (e) { console.error('The pointer cannot be left out of recordings:', (e as Error).message) } }

const allowed = () => !mac || systemPreferences.getMediaAccessStatus('screen') === 'granted'
const list = (size = { width: 0, height: 0 }) => desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: size, fetchWindowIcons: size.width > 0 })

export async function sources(win: BrowserWindow | null) {
  const own = win?.getMediaSourceId()
  // Asking for the list is also what makes a Mac show its permission question the first time.
  const got = await list({ width: 320, height: 200 }).catch(() => [])
  if (!allowed()) return { desktop: true, blocked: true, sources: [] }
  return { desktop: true, blocked: false, pointer: clean, sources: got.filter(s => s.id !== own && s.name && !s.thumbnail.isEmpty()).map((s, i) => ({ id: s.id, kind: s.id.startsWith('screen') ? 'screen' : 'window', name: s.id.startsWith('screen') ? (/^Entire/i.test(s.name) ? 'Whole screen' : s.name || `Screen ${i + 1}`) : s.name, thumb: s.thumbnail.toDataURL(), icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : '' })) }
}
export const screenSettings = () => shell.openExternal(mac ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture' : 'ms-settings:privacy').then(() => true, () => false)

/** Gives the page the one source that was picked in Cuelight, and nothing else. */
export function serveCapture(origin: () => string) {
  session.defaultSession.setDisplayMediaRequestHandler((req, give) => {
    void (async () => {
      const source = chosen && new URL(req.securityOrigin || 'http://x').origin === origin() ? (await list().catch(() => [])).find(s => s.id === chosen) : undefined
      if (!source) return give({})
      give({ video: source, ...(req.audioRequested ? { audio: 'loopback' as const } : {}) })
    })()
  })
}

// Neither reads the keyboard or the screen: only whether the left button is down, and where the recorded window is.
const MAC = `ObjC.import('CoreGraphics'); ObjC.import('Foundation')
function run(a) { const id = +a[0], out = $.NSFileHandle.fileHandleWithStandardOutput, say = s => out.writeData($(s + '\\n').dataUsingEncoding(4)); let was = 0, box = '', n = 0
  while (true) { const b = $.CGEventSourceButtonState(0, 0) ? 1 : 0; if (b !== was) { was = b; say('b ' + Date.now() + ' ' + b) }
    if (id && n++ % 12 === 0) { const w = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(8, id))) || [], r = w[0] && w[0].kCGWindowBounds; if (r) { const s = [r.X, r.Y, r.Width, r.Height].join(' '); if (s !== box) { box = s; say('w ' + Date.now() + ' ' + s) } } }
    $.NSThread.sleepForTimeInterval(0.008) } }`
const WIN = `param([long]$id)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Threading;
public static class Watch {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int n);
  static long Now() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds; }
  public static void Go(long id) { SetProcessDPIAware(); bool was = false; string box = ""; int n = 0, key = GetSystemMetrics(23) != 0 ? 2 : 1;
    while (true) { bool b = (GetAsyncKeyState(key) & 0x8000) != 0; if (b != was) { was = b; Console.WriteLine("b " + Now() + " " + (b ? 1 : 0)); }
      if (id != 0 && n++ % 12 == 0) { R r; if (DwmGetWindowAttribute(new IntPtr(id), 9, out r, 16) == 0) { string s = r.L + " " + r.T + " " + (r.Rt - r.L) + " " + (r.B - r.T); if (s != box) { box = s; Console.WriteLine("w " + Now() + " " + s); } } }
      Thread.Sleep(8); } } }
"@
[Watch]::Go($id)`

async function watch(id: string) {
  const windowId = id.startsWith('window:') ? id.split(':')[1] : '0', dir = path.join(os.tmpdir(), 'cuelight-recorder')
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, mac ? 'mouse.js' : 'mouse.ps1'); await writeFile(file, mac ? MAC : WIN)
  const child = helper = mac ? spawn('/usr/bin/osascript', ['-l', 'JavaScript', file, windowId], { stdio: ['ignore', 'pipe', 'ignore'] })
    : spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, windowId], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  // Without it a recording still has every movement, only no clicks.
  child.on('error', () => {})
  createInterface({ input: child.stdout! }).on('line', line => {
    const [kind, t, ...v] = line.trim().split(' '), n = v.map(Number)
    if (kind === 'b') { pressed = n[0]; const p = screen.getCursorScreenPoint(); mouse.push([+t, p.x, p.y, pressed]) }
    if (kind === 'w' && n.length === 4) { const r = { x: n[0], y: n[1], width: n[2], height: n[3] }, d = mac ? r : screen.screenToDipRect(null, r); areas.push({ t: +t, x: d.x, y: d.y, w: d.width, h: d.height }) }
  })
}
function quiet() { clearInterval(timer); helper?.kill(); helper = null; for (const k of ['Control+Alt+R', 'Control+Alt+P']) globalShortcut.unregister(k) }

export async function start(id: string, origin: string, win: BrowserWindow | null) {
  const source = (await list()).find(s => s.id === id)
  if (!source) return false
  quiet(); chosen = id; mouse = []; areas = []; pressed = 0
  const display = screen.getAllDisplays().find(d => String(d.id) === source.display_id) ?? screen.getPrimaryDisplay()
  if (id.startsWith('screen')) areas.push({ t: 0, x: display.bounds.x, y: display.bounds.y, w: display.bounds.width, h: display.bounds.height })
  if (mac || process.platform === 'win32') await watch(id).catch(() => {})
  let last = ''
  timer = setInterval(() => { const p = screen.getCursorScreenPoint(), k = `${p.x} ${p.y}`; if (k !== last && mouse.length < 400000) { last = k; mouse.push([Date.now(), p.x, p.y, pressed]) } }, 12)
  const tell = (what: string) => () => void win?.webContents.executeJavaScript(`void window.cuelight?.recording('${what}')`).catch(() => {})
  globalShortcut.register('Control+Alt+R', tell('stop')); globalShortcut.register('Control+Alt+P', tell('pause'))
  const area = display.workArea, w = 308, h = 60
  bar?.destroy()
  // A panel can float over full-screen apps by itself. Any other window needs the whole app to leave the Dock for that.
  const b = bar = new BrowserWindow({ ...(mac ? { type: 'panel' } : {}), width: w, height: h, x: Math.round(area.x + (area.width - w) / 2), y: Math.round(area.y + area.height - h - 18), frame: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, show: false, transparent: true, hasShadow: false, title: 'Cuelight recording', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  // Kept out of the recording itself.
  b.setContentProtection(true); b.setAlwaysOnTop(true, 'screen-saver'); b.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  b.on('closed', () => { if (bar === b) bar = null })
  b.once('ready-to-show', () => { b.showInactive(); win?.minimize() })
  void b.loadURL(`${origin}/#bar`)
  return true
}
export function stop(win: BrowserWindow | null) {
  quiet(); chosen = ''; bar?.destroy(); bar = null
  if (win?.isMinimized()) win.restore(); win?.show(); if (mac) app.focus({ steal: true }); win?.focus()
  const got = { mouse, areas }; mouse = []; areas = []
  return got
}
export const recording = () => !!bar
