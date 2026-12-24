import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { access, mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Worker } from 'node:worker_threads'
import { createCanvas, ImageData } from '@napi-rs/canvas'
import { WebSocketServer, type WebSocket } from 'ws'
import { EditError, type Edit } from '../shared/edits.ts'
import type { Project } from '../shared/schema.ts'
import { isLive } from '../shared/motion.ts'
import { boundsAt, usesPlugins } from '../shared/render.ts'
import { visualOf } from '../shared/plugins.ts'
import { Plugins } from './plugins.ts'
import { encoders, fits } from './ffmpeg.ts'
import { assetPath, FONT_FILES, still, outputSize, sendFrames, sharpImage } from './env.ts'
import { checkFolder, folderState, loadFolders, moveFolder, useFolder, type Kind } from './folders.ts'
import { EXPORTS, folderOf, FONTS, freeName, PORT, PROJECTS, ROOT, safeName, script } from './paths.ts'
import { pathToFileURL } from 'node:url'
import type { Update } from '../shared/update.ts'
import { Assistant, type Context } from './assistant.ts'
import { connectApp, listApps, node } from './connect.ts'
import { Work, type Task } from './work.ts'
import { ChatGPT } from './chatgpt.ts'
import { app, loadSettings, saveApp, saveSection, section, settingsSaved } from './settings.ts'
import { SOUNDS } from './library.ts'
import { Attachments, NOTHING, type Enclosed } from './attach.ts'
import { voiceIn } from './voice.ts'
import { Local } from './local.ts'
import { contactSheet, References } from './reference.ts'
import { beatsOf } from '../shared/recipe.ts'
import { moments, site, sitesIn } from '../shared/reference.ts'
import { PLAIN } from '../shared/style.ts'
import { Speech } from './captions.ts'
import { LocalAssistant } from './local-assistant.ts'
import { MAKERS } from '../shared/sound.ts'
import { Composer } from './composer.ts'
import { Sound, type Item, type Placement } from './sound.ts'
import { isMedia, Store, type Source } from './store.ts'
import { countFrames, type Job } from './mux.ts'
import { WindowExport, WindowFailed } from './window-export.ts'
import { Studio } from './studio.ts'
import { inspect, safeZone, textMoments, type Finding } from '../shared/check.ts'
import { styleSoundSchema } from '../shared/presets.ts'
import { tokensSchema } from '../shared/schema.ts'

const store = new Store()
const assistant = new Assistant(() => tell())
const gpt = new ChatGPT(() => tell(), url => void askDesktop('open', url).then(ok => { if (ok !== true) openIt(url) }))
const local = new Local(() => tellLocal()), speech = new Speech(store, local, () => sound.state.library), small = new LocalAssistant(() => tell(), local, speech, store), studio = new Studio(store, speech, local, () => sound.state.library), references = new References(speech, () => tellReference())
/** Sites the person named to the app's own assistant. It can't be talked into opening any other. */
const named = new Set<string>()
const helper = () => app.provider === 'chatgpt' ? gpt : app.provider === 'local' ? small : assistant
const work = new Work(() => tell())

/** Other apps using the editing tools right now, newest first. They check in every half a minute. */
type Visitor = { name: string; at: number; steps: { text: string; at: number }[] }
const visitors = new Map<string, Visitor>()
const entry = () => ({ command: process.env.CUELIGHT_DESKTOP ? process.execPath : node(), args: [script('mcp')], ...(process.env.CUELIGHT_DESKTOP ? { env: { ELECTRON_RUN_AS_NODE: '1' } } : {}) })
function visit(name: string, step: string) {
  const v = visitors.get(name) ?? { name, at: 0, steps: [] }
  v.at = Date.now(); if (step) v.steps = [...v.steps, { text: step, at: v.at }].slice(-30)
  visitors.set(name, v); if (visitors.size > 20) visitors.delete([...visitors.values()].sort((a, b) => a.at - b.at)[0].name)
  tell()
}

let round = 0, carrying = false, reply = ''
const working = () => helper().state.busy || carrying
/** Runs one request to its real end. A reply that stops with steps left, or is cut off, is picked up again by itself. */
async function converse(text: string, at: () => Context, quiet = '', files: Enclosed = NOTHING) {
  const mine = ++round, h = helper(), before = h.state.messages.length
  carrying = true
  // Carrying on with a request belongs to the same reply as its start.
  if (!quiet || !reply) reply = randomUUID()
  store.group = reply
  try {
    await h.send(text, at(), quiet, files)
    for (let turns = 0, idle = 0, drops = 0; turns < 6 && round === mine; turns++) {
      const cut = h.ended === 'failed'
      if (h.ended === 'stopped') break
      // A limit or a sign-in problem needs the person. A dropped connection only needs another try.
      if (cut && (h.state.notice?.kind !== 'error' || ++drops > 2 || !(work.left.length || h.state.messages.slice(before).some(m => m.parts.some(p => p.kind === 'step'))))) break
      if (!cut && (!work.left.length || idle >= 2)) break
      if (cut) await new Promise(r => setTimeout(r, 1500 * drops))
      if (round !== mine) break
      const done = work.done
      await h.send(work.nudge(cut), at(), cut ? 'Reconnected and carried on' : 'Carried on with the steps that were left')
      idle = work.done > done ? 0 : idle + 1
    }
  } finally { if (round === mine) { carrying = false; store.group = ''; work.drop(); tell() } }
}
function halt() { round++; carrying = false; store.group = ''; helper().stop(); work.drop(); tell() }
function useModels() {
  assistant.spend = app.claudeCredits
  assistant.choose(app.model, app.levels[`claude:${app.model}`] ?? '')
  const m = app.gptModel || gpt.state.models[0]?.id || ''; gpt.choose(app.gptModel, app.levels[`chatgpt:${m}`] ?? '')
}
const sound = new Sound(store, () => tellSound()), composer = new Composer(assistant, gpt, local, sound)
const attached = new Attachments(store)
/** Things only the window with the editor in it can do, such as running a plugin's sandboxed script. The newest window answers. */
const waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>(), editors = new Set<WebSocket>()
let requests = 0
function inWindow(plugin: string, kind: string, name: string, input: unknown) {
  const ws = [...editors].filter(w => w.readyState === 1).at(-1)
  if (!ws) throw new EditError('The Cuelight window has to be open for this.')
  return new Promise<unknown>((ok, no) => {
    const n = ++requests, end = () => { clearTimeout(timer); ws.off('close', gone); waiting.delete(n) }, gone = () => { end(); no(new EditError('The Cuelight window was closed.')) }
    const timer = setTimeout(() => { end(); no(new EditError('The plugin took too long to answer.')) }, 11 * 60e3)
    waiting.set(n, { ok: v => { end(); ok(v) }, no: e => { end(); no(e) } }); ws.on('close', gone); ws.send(JSON.stringify({ asked: { n, plugin, kind, name, input } }))
  })
}
const plugins: Plugins = new Plugins(() => { const s = JSON.stringify({ plugins: plugins.list }); for (const c of sockets.clients) if (c.readyState === 1) c.send(s) }, {
  project: () => store.project, edit: (edits, label, from) => store.edit(edits, label, from), window: async (...a) => inWindow(...a), exportsReady,
  frame: async (t, width) => `data:image/jpeg;base64,${(await frames([t], width))[0].image}`,
  importFile: async (name, data) => { const dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight-')); try { const f = path.join(dir, `file${path.extname(name).toLowerCase()}`); await writeFile(f, data); return await store.importFile(f, name) } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}) } },
  exportVideo: async o => { await startExport(o); while (exporting.status === 'running') await new Promise(r => setTimeout(r, 300)); if (exporting.status !== 'done') throw new EditError(exporting.error || 'The export was cancelled.'); return path.basename(exporting.file) },
})
/** Plugins a video needs that aren't there. */
const lacking = (p: Project, from = 0, to = p.settings.duration) => [...new Set(p.layers.filter(l => !l.hidden && l.start < to && l.start + l.duration > from).flatMap(l => [...(l.type === 'plugin' && !visualOf(plugins.list, l.use) ? [l.use] : []), ...l.filters.filter(f => !visualOf(plugins.list, f.use)).map(f => f.use)]).map(u => u.split('/')[0]))]
const DIST = path.join(ROOT, 'web', 'dist')
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.flac': 'audio/flac', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.mov': 'video/quicktime' }

type ExportState = { status: 'idle' | 'running' | 'done' | 'failed' | 'cancelled'; done: number; total: number; file: string; error: string; encoder: string; seconds: number }
let exporting: ExportState = { status: 'idle', done: 0, total: 0, file: '', error: '', encoder: '', seconds: 0 }
type Running = { cancel(): Promise<void> }
let running: Running | null = null
const films = new Map<string, WindowExport>()
/** 3D scenes and plugins are only drawn in a window. */
const hasScene = (p: Project, t?: number) => usesPlugins(p, t) || p.layers.some(l => l.type === 'stage' && !l.hidden && (t === undefined || isLive(p, l, t)))
/** Hands a job to a hidden window of the desktop app. */
function shoot(f: WindowExport) {
  films.set(f.id, f)
  void askDesktop('film', f.id).then(ok => { if (ok !== true) f.fail() })
  void f.done.catch(() => {}).finally(() => { films.delete(f.id); void askDesktop('film-over', f.id) })
}
let shots: Promise<unknown> = Promise.resolve()
/** Finished pictures of a project. The graphics card draws the ones with 3D in them, one window at a time. */
async function pictures(p: Project, times: number[], width: number) {
  const drawn = await Promise.all(times.map(t => still(p, t, width))), deep = times.flatMap((t, i) => hasScene(p, t) ? [i] : [])
  if (!deep.length || !process.env.CUELIGHT_DESKTOP) return drawn
  const job = shots.then(async () => {
    const quality = Math.max(16, Math.round(Math.min(p.settings.width, p.settings.height) * width / p.settings.width / 2) * 2), { W, H } = outputSize(p, quality)
    const f = new WindowExport({ project: p, from: 0, to: 1, quality, format: 'mp4', transparent: false, encoder: { id: 'none', label: '', args: [] }, output: '' }, () => {}, deep.map(i => times[i]))
    shoot(f); await f.done
    deep.forEach((i, k) => { const d = f.pictures[k], c = createCanvas(W, H); if (d?.length !== W * H * 4) return; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d.buffer, d.byteOffset, d.length), W, H), 0, 0); drawn[i].canvas.getContext('2d').drawImage(c, 0, 0, drawn[i].canvas.width, drawn[i].canvas.height) })
  }).catch(e => { console.error(`The 3D pictures were not drawn: ${(e as Error).message}`) })
  shots = job; await job
  return drawn
}

async function startExport(o: Record<string, unknown>) {
  if (exporting.status === 'running') throw new EditError('An export is already running.')
  const p = store.project, s = p.settings, num = (v: unknown, d: number) => typeof v === 'number' && Number.isFinite(v) ? v : d
  const from = Math.max(0, num(o.from, 0)), to = Math.min(s.duration, num(o.to, s.duration)), gone = lacking(p, from, to)
  if (gone.length) throw new EditError(`This video uses ${gone.length === 1 ? 'a plugin' : 'plugins'} that ${gone.length === 1 ? 'is' : 'are'} turned off or not installed: ${gone.join(', ')}. Look in Settings > Plugins, or hide what uses ${gone.length === 1 ? 'it' : 'them'}.`)
  if (to - from < 1 / s.fps) throw new EditError('The section to export is empty.')
  exporting = { status: 'running', done: 0, total: 1, file: '', error: '', encoder: '', seconds: 0 }
  let job: Job
  try {
    // Exporting needs the memory and the graphics card more.
    await local.unload()
    const quality = Math.round(Math.min(4320, Math.max(16, num(o.quality, s.quality))) / 2) * 2, { W, H } = outputSize(p, quality)
    const list = (await encoders()).filter(e => fits(e, W, H)), encoder = list.find(e => e.id === o.encoder) ?? list[0]
    if (!encoder) throw new EditError('No working video encoder was found. Run "npm run doctor".')
    const format = o.format === 'prores' ? 'prores' : 'mp4', ext = format === 'prores' ? '.mov' : '.mp4'
    await exportsReady()
    const stem = safeName(String(o.name || s.name))
    let output = path.join(EXPORTS, stem + ext)
    for (let n = 2; await access(output).then(() => true, () => false); n++) output = path.join(EXPORTS, `${stem} ${n}${ext}`)
    job = { project: p, from, to, quality, format, transparent: format === 'prores' && o.transparent === true, encoder, output }
    exporting = { ...exporting, file: output, encoder: format === 'prores' ? 'ProRes' : encoder.label }
  } catch (e: unknown) { exporting = { ...exporting, status: 'failed', error: (e as Error).message }; throw e }
  // It may have been cancelled while the encoders were being tried.
  if (exporting.status !== 'running') return
  const began = Date.now(), made: Job = job
  const finish = (r: Running, patch: Partial<ExportState>) => {
    if (running !== r) return
    running = null; exporting = { ...exporting, ...patch, seconds: (Date.now() - began) / 1000 }; broadcast(); store.tidy()
    if (patch.status !== 'done') void scrap(made.output)
    else if (app.reveal) openIt(EXPORTS)
  }
  const step = (r: Running, done: number, total: number) => { if (running === r) { exporting = { ...exporting, done, total, seconds: (Date.now() - began) / 1000 }; broadcast() } }
  const onProcessor = () => {
    const w = new Worker(pathToFileURL(script('export-worker')), { workerData: { job: made, folder: folderOf(made.project.id) } }), r: Running = running = { cancel: async () => { await w.terminate() } }
    w.on('message', m => { if (m.ok) finish(r, { status: 'done', done: exporting.total }); else if (m.error) finish(r, { status: 'failed', error: m.error }); else step(r, m.done, m.total) })
    w.on('error', (e: Error) => finish(r, { status: 'failed', error: e.message }))
    w.on('exit', () => finish(r, { status: 'failed', error: 'The export stopped unexpectedly.' }))
  }
  const deep = hasScene(p), NEEDS = 'This video has a 3D scene or something made by a plugin, which only the Cuelight app can export, with a working graphics card. Update the graphics driver, or hide it and try again.'
  if (!process.env.CUELIGHT_DESKTOP || process.env.CUELIGHT_PLAIN_EXPORT) { if (deep) { exporting = { ...exporting, status: 'failed', error: NEEDS }; throw new EditError(NEEDS) } onProcessor() }
  else {
    const f = new WindowExport(made, done => { if (f.card && running === r && !exporting.encoder.includes(f.card)) exporting = { ...exporting, encoder: made.format === 'mp4' && made.encoder.id !== 'libx264' ? f.card : `${f.card} and ${exporting.encoder}` }; step(r, done, countFrames(made)) }), r: Running = running = { cancel: async () => f.cancel() }
    shoot(f)
    void f.done.then(() => finish(r, { status: 'done', done: exporting.total }), e => {
      if (running !== r) return
      // The window may be missing something that drawing on the processor doesn't need.
      if (e instanceof WindowFailed && deep) finish(r, { status: 'failed', error: NEEDS })
      else if (e instanceof WindowFailed) { console.error(`Exporting on the processor instead: ${e.message}`); exporting = { ...exporting, encoder: made.format === 'prores' ? 'ProRes' : made.encoder.label }; onProcessor() } else finish(r, { status: 'failed', error: e.message })
    })
  }
  broadcast()
}
/** Removes an unfinished video. Whatever was writing it needs a moment to let go of the file. */
async function scrap(file: string) { for (let n = 0; n < 6; n++) { await new Promise(r => setTimeout(r, 400)); if (await rm(file, { force: true }).then(() => true, () => false) && n) return } }
async function cancelExport() {
  if (!running) { if (exporting.status === 'running') { exporting = { ...exporting, status: 'cancelled' }; broadcast() } return }
  const r = running, file = exporting.file
  running = null; exporting = { ...exporting, status: 'cancelled' }
  broadcast(); await r.cancel().catch(() => {}); store.tidy(); await scrap(file)
}

const frames = (times: number[], width: number) => store.using(() => drawFrames(times, width))
async function drawFrames(times: number[], width: number) {
  const p = store.project
  const when = times.slice(0, 8).map(t => Math.min(Math.max(0, t), p.settings.duration)), drawn = await pictures(p, when, width)
  return Promise.all(when.map(async (at, i) => {
    const { canvas, env } = drawn[i]
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D, { width: W, height: H } = p.settings, r = Math.round
    const layers = p.layers.filter(l => isLive(p, l, at)).map(l => {
      const b = boundsAt(ctx, env, p, l, at), over = Math.max(b.w / 2 - b.x, b.x + b.w / 2 - W, b.h / 2 - b.y, b.y + b.h / 2 - H)
      return { id: l.id, type: l.type, centre: [r(b.x), r(b.y)], size: [r(b.w), r(b.h)], ...(over > 4 ? { pastEdgeBy: r(over) } : {}) }
    })
    return { t: at, image: (await canvas.encode('jpeg', 86)).toString('base64'), layers }
  }))
}

/** Looks for what would spoil an export: missing files, text under the buttons of an app, a scene that can't be drawn. */
const check = (from: number, to: number) => store.using(async (): Promise<Finding[]> => {
  const p = store.project, out = inspect(p, from, to), { width: W, height: H } = p.settings, z = safeZone(W, H), known = new Set<string>()
  for (const a of await studio.missing(p)) out.unshift({ level: 'stop', text: `The file of ${a.name} is missing from the project folder.` })
  if (hasScene(p) && !process.env.CUELIGHT_DESKTOP) out.unshift({ level: 'stop', text: `${p.layers.some(l => l.type === 'stage' && !l.hidden) ? 'The 3D scene' : 'What plugins draw'} can only be exported from the Cuelight app.` })
  for (const id of lacking(p, from, to)) out.unshift({ level: 'stop', text: `The plugin "${id}" is turned off or not installed. Look in Settings > Plugins, or hide what uses it.` })
  for (const t of textMoments(p, from, to)) {
    const { canvas, env } = await still({ ...p, layers: p.layers.filter(l => (l.type === 'text' || l.type === 'captions') && isLive(p, l, t)) }, t, 64), ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
    for (const l of p.layers) {
      if (l.type !== 'text' && l.type !== 'captions' || !isLive(p, l, t) || known.has(l.id)) continue
      const b = boundsAt(ctx, env, p, l, t); if (b.w < 2 || b.h < 2 || b.w > W * 1.6) continue
      const off = b.x - b.w / 2 < -4 || b.x + b.w / 2 > W + 4 || b.y - b.h / 2 < -4 || b.y + b.h / 2 > H + 4, near = b.x - b.w / 2 < W * z.left - 2 || b.x + b.w / 2 > W * (1 - z.right) + 2 || b.y - b.h / 2 < H * z.top - 2 || b.y + b.h / 2 > H * (1 - z.bottom) + 2
      if (off || near && H > W) { known.add(l.id); out.push({ level: 'look', id: l.id, at: t, text: off ? `${l.name || l.id} runs off the picture.` : `${l.name || l.id} is where phone apps put their buttons and description.` }) }
    }
  }
  return out.slice(0, 40)
})
const spans = (v: unknown): [number, number][] | undefined => Array.isArray(v) ? v.slice(0, 2000).flatMap((x): [number, number][] => { const [a, b] = Array.isArray(x) ? x.map(Number) : [Number(x?.from), Number(x?.to)]; return Number.isFinite(a) && Number.isFinite(b) && b > a ? [[a, b]] : [] }) : undefined
const spot = (b: Record<string, unknown>) => ({ video: typeof b.video === 'string' && b.video ? b.video : undefined, t: Number(b.t) || 0, x: Number(b.x), y: Number(b.y), size: Number(b.size) > 0 ? Number(b.size) : undefined })
/** A person's own text has to fit the shape it is for, and says so if it doesn't. */
function shaped<T>(s: { safeParse(v: unknown): { success: boolean; data?: T; error?: { issues: { path: PropertyKey[]; message: string }[] } } }, v: unknown): T { const r = s.safeParse(v); if (!r.success) { const i = r.error!.issues[0]; throw new EditError(`${i.path.map(String).join('.') || 'That'}: ${i.message}`) } return r.data as T }

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = []
  let n = 0
  for await (const d of req) { n += d.length; if (n > 20e6) throw new EditError('That request is too large.'); parts.push(d) }
  if (!n) return {}
  try { const v = JSON.parse(Buffer.concat(parts).toString()); if (v && typeof v === 'object') return v } catch { /* below */ }
  throw new EditError('The request was not valid JSON.')
}
const amount = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined
function soundItem(v: Record<string, unknown>): Item {
  const text = (k: string, max: number) => typeof v[k] === 'string' && v[k] ? (v[k] as string).slice(0, max) : undefined
  return { kind: v.kind as Item['kind'], text: String(v.text ?? ''), seconds: typeof v.seconds === 'number' && v.seconds > 0 ? v.seconds : undefined, model: text('model', 100), voice: text('voice', 100), name: text('name', 80), loop: v.loop === true, instrumental: v.instrumental !== false,
    at: places(v.at) }
}
/** Only how captions look. What they say and when comes from listening. */
function looks(v: unknown) { const { words: _, id: __, type: ___, start: ____, duration: _____, trim: ______, heard: _______, ...look } = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>; return look }
/** Fires if whoever asked goes away before the answer. */
function gone(res: ServerResponse) { const c = new AbortController(); res.on('close', () => { if (!res.writableEnded) c.abort() }); return c.signal }
const places = (at: unknown) => (Array.isArray(at) ? at.slice(0, 200) : []).map((a): Placement => ({ start: amount(a?.start, 0, 7200) ?? 0, volume: amount(a?.volume, 0, 4), fadeIn: amount(a?.fadeIn, 0, 60), fadeOut: amount(a?.fadeOut, 0, 60), duration: amount(a?.duration, 0.05, 7200) }))
/** The person's own starting point for a new project. */
function fresh() { const [width, height] = app.size.split('x').map(Number); return { width, height, quality: app.quality, fps: app.fps, duration: app.length, desktop: { style: app.style, bar: false, clock: '9:41', app: 'Finder' } } }
/** Opening another project now would lose a sound that has already been paid for. */
function settled() {
  if (sound.busy) throw new EditError('Wait for the sound to finish generating, then switch projects.')
  if (gpt.state.imaging) throw new EditError('Wait for the image to finish, then switch projects.')
  if (store.locked) throw new EditError('Projects are being moved. Try again in a moment.')
  if (working()) throw new EditError('The assistant is still working on this project. Wait for it to finish, or stop it first.')
}
async function exportsReady() { try { await mkdir(EXPORTS, { recursive: true }) } catch { throw new EditError(`The exports folder "${EXPORTS}" cannot be reached. Connect its drive, or choose another folder in Settings.`) } }

/** Asks the desktop app for something only it can do: the system's folder window, or the Trash. */
const questions = new Map<number, (v: unknown) => void>()
let asked = 0
type Wish = 'folder' | 'trash' | 'open' | 'attention' | 'sources' | 'screen-settings' | 'record' | 'recorded' | 'update' | 'theme' | 'film' | 'film-over' | 'menu'
function askDesktop(what: Wish, target: string) {
  if (!process.env.CUELIGHT_DESKTOP || !process.send) return Promise.resolve(undefined)
  return new Promise<unknown>(ok => { questions.set(++asked, ok); process.send!({ ask: asked, what, path: target }) })
}
async function deleteProject(id: string) {
  settled(); await store.read(id)
  if (exporting.status === 'running') throw new EditError('Wait for the export to finish, then delete the project.')
  if (id === store.project.id) {
    if (store.importing) throw new EditError('Wait for the import to finish, then delete the project.')
    const next = (await store.list()).find(p => p.id !== id)
    if (next) await store.open(next.id); else await store.create('Untitled', fresh())
  }
  await store.using(async () => {
  const dir = store.dir(id)
  if (await askDesktop('trash', dir) !== true) { const bin = path.join(PROJECTS, 'Deleted projects'); await mkdir(bin, { recursive: true }); await rename(dir, path.join(bin, `${path.basename(dir)} ${Date.now()}`)) }
  })
}
async function changeFolder(kind: Kind, wanted: unknown, move: boolean) {
  const dir = await checkFolder(kind, wanted)
  if (kind === 'exports') { if (exporting.status === 'running') throw new EditError('Wait for the export to finish first.'); await useFolder(kind, dir); shareFolders(); return { left: 0 } }
  if (dir === PROJECTS) { await useFolder(kind, dir); shareFolders(); return { left: 0 } }
  settled()
  if (exporting.status === 'running' || store.importing || working()) throw new EditError('Wait for the export, import or assistant to finish first.')
  const was = store.project.id, from = PROJECTS
  let left = 0
  store.locked = true
  try {
    await store.close()
    if (store.saveError) throw new EditError(store.saveError)
    if (move) for (const p of await store.list()) await moveFolder(path.join(from, p.folder), path.join(dir, freeName(dir, p.folder))).catch(e => { left++; console.warn(`${p.folder} was not moved: ${e.message}`) })
    await useFolder(kind, dir); await store.list()
  } finally { store.locked = false }
  await store.open(was).catch(() => store.openLatest()); await store.tidyAll()
  shareFolders(); return { left }
}
function shareFolders() { const s = JSON.stringify({ folders: folderState() }); for (const c of sockets.clients) if (c.readyState === 1) c.send(s) }
const thumbs = new Map<string, Buffer>()
/** A small picture of a project, from the first moment that has something on screen. */
const thumb = (id: string) => store.using(() => drawThumb(id))
async function drawThumb(id: string) {
  const p = id === store.project.id ? store.project : await store.read(id), key = `${id} ${(await stat(path.join(store.dir(id), 'project.json'))).mtimeMs}`, hit = thumbs.get(key)
  if (hit) return hit
  const d = p.settings.duration, t = [d * 0.35, ...p.layers.map(l => l.start + l.duration / 2)].find(t => t <= d && p.layers.some(l => l.type !== 'cursor' && isLive(p, l, t))) ?? 0
  const jpg = await (await pictures(p, [t], p.settings.width >= p.settings.height ? 480 : 270))[0].canvas.encode('jpeg', 82)
  if (thumbs.size > 200) thumbs.clear()
  thumbs.set(key, jpg); return jpg
}
const stills = async (p: Project, times: number[], width: number) => Promise.all((await pictures(p, times, width)).map(d => d.canvas.encode('jpeg', 84)))
const source = (v: unknown): Source => v === 'claude' ? 'claude' : 'you'

async function sendFile(req: IncomingMessage, res: ServerResponse, root: string, name: string, cache = 'no-cache') {
  const file = path.resolve(root, name)
  if (file !== root && !file.startsWith(root + path.sep)) return send(res, 404, { error: 'Not found' })
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return send(res, 404, { error: 'Not found' })
  const head: http.OutgoingHttpHeaders = { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': cache, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' }
  // Frames only ever hold plugins, and those are handed over as text. None of them may load a page, which could carry something out.
  if (path.extname(file) === '.html') head['Content-Security-Policy'] = "frame-src 'none'; object-src 'none'; base-uri 'self'"
  const asks = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/), m = asks && (asks[1] || asks[2]) ? asks : null
  let start = 0, end = info.size - 1
  if (m) {
    start = m[1] ? +m[1] : Math.max(0, info.size - +m[2]); if (m[1] && m[2]) end = Math.min(end, +m[2])
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }); return res.end() }
    head['Content-Range'] = `bytes ${start}-${end}/${info.size}`
  }
  head['Content-Length'] = Math.max(0, end - start + 1)
  res.writeHead(m ? 206 : 200, head)
  if (!info.size || req.method === 'HEAD') return res.end()
  await pipeline(createReadStream(file, { start, end }), res).catch(() => {})
}
function send(res: ServerResponse, code: number, data: unknown) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }

/** Only this computer's own editor may talk to the server; other websites open in the browser may not. */
function trusted(req: IncomingMessage) {
  const hosts = [`127.0.0.1:${PORT}`, `localhost:${PORT}`]
  return hosts.includes(req.headers.host ?? '') && (!req.headers.origin || hosts.some(h => req.headers.origin === `http://${h}`))
}

/** Something only the person decides, by pressing a button in the editor. No tool of an assistant can do it. */
function pressed(req: IncomingMessage) { if (!req.headers.origin) throw new EditError('Only the person using Cuelight can do this, in Settings > Plugins.') }
async function upload(req: IncomingMessage, name: string) {
  if (!isMedia(name)) throw new EditError(`"${name}" is not a supported image, sound or video file.`)
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight-'))
  try { const file = path.join(dir, 'upload' + path.extname(name).toLowerCase()); await pipeline(req, createWriteStream(file)); return await store.importFile(file, name) }
  finally { await rm(dir, { recursive: true, force: true }).catch(() => {}) }
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://x'), at = `${req.method} ${url.pathname}`
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (url.pathname.startsWith('/media/')) return sendFile(req, res, path.join(store.dir(), 'assets'), decodeURIComponent(url.pathname.slice(7)), 'max-age=31536000')
    if (url.pathname.startsWith('/attached/')) { const f = attached.picture(decodeURIComponent(url.pathname.slice(10))); return f ? sendFile(req, res, f.dir, f.name, 'max-age=3600') : send(res, 404, { error: 'Not found' }) }
    if (url.pathname.startsWith('/voice/')) { const a = store.project.assets.find(a => a.id === decodeURIComponent(url.pathname.slice(7)) && (a.kind === 'audio' || a.kind === 'video')); return a ? send(res, 200, await store.using(() => voiceIn(path.join(store.dir(), 'assets', a.file))).catch(() => [])) : send(res, 404, { error: 'Not found' }) }
    if (url.pathname.startsWith('/style/')) { const [id, file] = url.pathname.slice(7).split('/').map(decodeURIComponent), f = studio.styles.picture(id, file ?? ''); return f ? sendFile(req, res, f.dir, f.name) : send(res, 404, { error: 'Not found' }) }
    if (url.pathname.startsWith('/library/')) { const f = sound.savedFile(decodeURIComponent(url.pathname.slice(9))); return f ? sendFile(req, res, SOUNDS, f, 'max-age=31536000') : send(res, 404, { error: 'Not found' }) }
    if (url.pathname.startsWith('/sound/')) { const f = await store.soundOf(decodeURIComponent(url.pathname.slice(7)), Math.min(1, Math.max(0, Number(url.searchParams.get('clean')) || 0))); return f ? sendFile(req, res, path.dirname(f), path.basename(f), 'max-age=31536000') : send(res, 404, { error: 'Not found' }) }
    if (url.pathname.startsWith('/plugin/')) { const [id, ...rest] = url.pathname.slice(8).split('/').map(decodeURIComponent), f = await plugins.file(id, rest.join('/')); if (!f) return send(res, 404, { error: 'Not found' }); res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox"); return sendFile(req, res, f.dir, f.name) }
    if (url.pathname.startsWith('/exports/')) return sendFile(req, res, EXPORTS, decodeURIComponent(url.pathname.slice(9)))
    if (url.pathname.startsWith('/font/')) { const f = FONT_FILES[decodeURIComponent(url.pathname.slice(6))]; return f ? sendFile(req, res, FONTS, f, 'max-age=31536000') : send(res, 404, {}) }
    if (url.pathname.startsWith('/film/')) {
      const q = url.searchParams, f = films.get(q.get('id') ?? ''), l = f?.layer(q.get('layer') ?? '')
      if (!f) return send(res, 404, { error: 'Not found' })
      if (url.pathname === '/film/frames' && l) { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return sendFrames(f.job.project, l, Number(q.get('t')) || 0, f.scale, res) }
      if (url.pathname === '/film/file') { const a = f.job.project.assets.find(a => a.id === q.get('asset') && (a.kind === 'lut' || a.kind === 'model')); if (a) { const file = assetPath(f.job.project, a.file); return sendFile(req, res, path.dirname(file), path.basename(file)) } }
      const im = url.pathname === '/film/image' ? await sharpImage(f.job.project, q.get('asset') ?? '', f.scale) : null
      if (typeof im === 'string') return sendFile(req, res, path.dirname(im), path.basename(im))
      if (!im) return send(res, 404, { error: 'Not found' })
      res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(im)
    }
    if (!url.pathname.startsWith('/api/')) return sendFile(req, res, DIST, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1)))
  }
  switch (at) {
    case 'GET /api/state': return send(res, 200, { ...store.state(), exporting, working: working() })
    case 'GET /api/apps': return send(res, 200, { apps: await listApps(entry()), entry: entry() })
    case 'GET /api/plugins': return send(res, 200, plugins.list)
    case 'GET /api/plugins/assets': return send(res, 200, { files: await plugins.assets(url.searchParams.get('id') ?? '') })
    case 'GET /api/plugins/tools': return send(res, 200, plugins.tools())
    case 'POST /api/plugins/file': { pressed(req); const parts: Buffer[] = []; let n = 0; for await (const d of req) { n += d.length; if (n > 80e6) throw new EditError('That file is too large to be a plugin.'); parts.push(d) } return send(res, 200, await plugins.stage({ packed: Buffer.concat(parts), name: url.searchParams.get('name') ?? '' })) }
    case 'GET /api/styles': return send(res, 200, await studio.styles.load())
    case 'GET /api/sound': return send(res, 200, sound.state)
    case 'GET /api/projects': return send(res, 200, await store.list())
    case 'GET /api/projects/thumb': { const jpg = await thumb(url.searchParams.get('id') ?? ''); res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=31536000' }); return res.end(jpg) }
    case 'GET /api/projects/assets': return send(res, 200, (await store.read(url.searchParams.get('id') ?? '')).assets)
    case 'GET /api/projects/media': { const id = url.searchParams.get('id') ?? ''; await store.read(id); return sendFile(req, res, path.join(store.dir(id), 'assets'), url.searchParams.get('file') ?? '', 'max-age=3600') }
    case 'GET /api/encoders': return send(res, 200, (await encoders()).map(({ id, label }) => ({ id, label })))
    case 'GET /api/snapshot': {
      const [{ canvas }] = await pictures(store.project, [Number(url.searchParams.get('t')) || 0], store.project.settings.width)
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Disposition': 'attachment; filename="frame.png"' }); return res.end(await canvas.encode('png'))
    }
    case 'POST /api/assets': return send(res, 200, await upload(req, url.searchParams.get('name') ?? ''))
    case 'POST /api/attach': return send(res, 200, await attached.add(req, (url.searchParams.get('name') ?? '').slice(-120)))
  }
  if (req.method !== 'POST') return send(res, 404, { error: 'Not found' })
  const b = await body(req)
  switch (at) {
    case 'POST /api/edit':
      if (!Array.isArray(b.edits)) throw new EditError('"edits" must be a list.')
      if (source(b.source) === 'claude') b.edits = plugins.dress(b.edits as Edit[], store.project.settings)
      store.edit(b.edits as Edit[], String(b.label ?? '').slice(0, 120), source(b.source)); return send(res, 200, { revision: store.revision })
    case 'POST /api/attach/asset': return send(res, 200, await attached.fromProject(b.id))
    case 'POST /api/attach/frame': { const t = Math.min(store.project.settings.duration, Math.max(0, Number(b.t) || 0)), [{ canvas }] = await pictures(store.project, [t], Math.min(1920, store.project.settings.width)); return send(res, 200, await attached.add(Readable.from([await canvas.encode('png')]), `The video at ${t.toFixed(2)}s.png`)) }
    case 'POST /api/attach/use': return send(res, 200, await attached.use(b.id))
    case 'POST /api/plugins/stage': pressed(req); return send(res, 200, await plugins.stage(typeof b.folder === 'string' ? { folder: b.folder } : { link: String(b.link ?? '').slice(0, 500) }))
    case 'POST /api/plugins/pick': { pressed(req); const got = await askDesktop('folder', os.homedir()); return send(res, 200, { path: typeof got === 'string' ? got : null, picker: !!process.env.CUELIGHT_DESKTOP }) }
    case 'POST /api/plugins/accept': pressed(req); return send(res, 200, { id: await plugins.accept(b.token) })
    case 'POST /api/plugins/turn': pressed(req); await plugins.turn(b.id, b.on === true); return send(res, 200, {})
    case 'POST /api/plugins/allow': pressed(req); await plugins.allow(b.id); return send(res, 200, {})
    case 'POST /api/plugins/remove': pressed(req); await plugins.remove(b.id); return send(res, 200, {})
    case 'POST /api/plugins/update': pressed(req); return send(res, 200, await plugins.update(b.id))
    case 'POST /api/plugins/look': await plugins.look(); return send(res, 200, {})
    case 'POST /api/plugins/show': pressed(req); openIt(plugins.folder(plugins.find(b.id).id)); return send(res, 200, {})
    case 'POST /api/plugins/problem': await plugins.problem(b.id, String(b.problem ?? ''), b.off === true); return send(res, 200, {})
    case 'POST /api/plugins/ask': pressed(req); return send(res, 200, { value: await plugins.ask(String(b.id), String(b.what), Array.isArray(b.args) ? b.args : []) ?? null })
    case 'POST /api/plugins/run': pressed(req); return send(res, 200, { value: await plugins.run(b.id, String(b.kind), String(b.name), b.input) ?? null })
    case 'POST /api/plugins/tool': return send(res, 200, { text: await plugins.tool(String(b.name), b.input && typeof b.input === 'object' ? b.input as Record<string, unknown> : {}) })
    case 'POST /api/plugins/answer': { pressed(req); const w = waiting.get(Number(b.n)); if (typeof b.error === 'string') w?.no(new EditError(b.error)); else w?.ok(b.value); return send(res, 200, {}) }
    case 'POST /api/undo': return send(res, 200, { entry: store.undo(b.one === true) })
    case 'POST /api/redo': return send(res, 200, { entry: store.redo(b.one === true) })
    case 'POST /api/projects/create': settled(); await store.create(String(b.name || 'Untitled').slice(0, 120), fresh()); return send(res, 200, { id: store.project.id })
    case 'POST /api/projects/open': settled(); await store.open(String(b.id)); return send(res, 200, { id: store.project.id })
    case 'POST /api/projects/rename': { const name = String(b.name ?? '').trim().slice(0, 120); if (!name) throw new EditError('Give the project a name.'); settled(); await store.rename(String(b.id), name); return send(res, 200, {}) }
    case 'POST /api/projects/duplicate': settled(); return send(res, 200, { id: await store.duplicate(String(b.id)) })
    case 'POST /api/projects/delete': await deleteProject(String(b.id)); return send(res, 200, {})
    case 'POST /api/folders/pick': { const got = await askDesktop('folder', b.kind === 'exports' ? EXPORTS : PROJECTS); return send(res, 200, { path: typeof got === 'string' ? got : null }) }
    case 'POST /api/folders': return send(res, 200, await changeFolder(b.kind === 'exports' ? 'exports' : 'projects', b.path, b.move === true))
    case 'POST /api/folders/show': if (b.kind === 'projects') openIt(PROJECTS); else { await exportsReady(); openIt(EXPORTS) } return send(res, 200, {})
    case 'POST /api/frames': {
      const times = Array.isArray(b.times) ? b.times.map(Number).filter(Number.isFinite) : []
      return send(res, 200, await frames(times.length ? times : [0], Math.min(1920, Math.max(160, Number(b.width) || 960))))
    }
    case 'POST /api/assets/path': {
      const file = String(b.path)
      if (!path.isAbsolute(file) || !(await stat(file).catch(() => null))?.isFile()) throw new EditError(`There is no file at "${file}". Give its full path.`)
      return send(res, 200, await store.importFile(file, path.basename(file)))
    }
    case 'POST /api/assets/from-project': return send(res, 200, await store.importFrom(String(b.id), Array.isArray(b.assets) ? b.assets.map(String) : []))
    case 'POST /api/assets/svg': {
      return send(res, 200, await upload(Readable.from([Buffer.from(String(b.svg))]) as IncomingMessage, safeName(String(b.name || 'drawing')).replace(/\.svg$/i, '') + '.svg'))
    }
    case 'POST /api/settings': await change(b); return send(res, 200, {})
    case 'POST /api/local/get': await local.get(b.id); return send(res, 200, {})
    case 'POST /api/local/pause': local.pause(b.id); return send(res, 200, {})
    case 'POST /api/local/remove': await local.remove(b.id); return send(res, 200, {})
    case 'POST /api/local/unload': await local.unload(); return send(res, 200, {})
    case 'POST /api/local/help': {
      if (!app.localHelp) throw new EditError('The user has turned off the local helper. Do this job yourself.')
      if (app.provider === 'local' && small.state.busy) throw new EditError('The local model is busy as the assistant.')
      return send(res, 200, await speech.help({ instructions: String(b.instructions ?? '').slice(0, 6000), text: String(b.text ?? '').slice(0, 400000), transcript: b.transcript === true, list: b.list === true }, gone(res)))
    }
    case 'POST /api/reference/get': await references.get(); return send(res, 200, {})
    case 'POST /api/reference/remove': await references.remove(); return send(res, 200, {})
    case 'POST /api/reference/watch': {
      if (!app.references) throw new EditError('The user has turned off reference videos in Settings > Assistant.')
      const link = String(b.url ?? '').slice(0, 2000), host = site(URL.canParse(link) ? new URL(link).hostname : '')
      if (b.own === true && !named.has(host)) throw new EditError('The user has not given a link to that site in this conversation. Only open links the user gave you, exactly as they wrote them. Ask them to paste the link.')
      return send(res, 200, await references.watch(link, String(b.language ?? ''), b.own === true ? 7200 : 40, gone(res)) ?? { working: references.state.job ?? true })
    }
    case 'POST /api/reference/view': if (!app.references) throw new EditError('The user has turned off reference videos in Settings > Assistant.'); return send(res, 200, await references.view(String(b.reference ?? ''), { times: Array.isArray(b.times) && b.times.length ? b.times.map(t => amount(t, 0, 7200) ?? 0) : undefined, from: amount(b.from, 0, 7200), to: amount(b.to, 0, 7200) }))
    case 'POST /api/check': return send(res, 200, await check(amount(b.from, 0, 7200) ?? 0, amount(b.to, 0, 7200) ?? store.project.settings.duration))
    case 'POST /api/words': return send(res, 200, await studio.transcript(String(b.language ?? ''), { least: amount(b.least, 0.1, 10), keep: amount(b.keep, 0, 2), fillers: b.fillers !== false }, gone(res)))
    case 'POST /api/index-clip': return send(res, 200, await studio.index(String(b.asset ?? ''), String(b.language ?? '')))
    case 'POST /api/cut': return send(res, 200, studio.cut({ remove: spans(b.remove), keep: spans(b.keep) }, String(b.label || 'Cut').slice(0, 120), source(b.source)))
    case 'POST /api/track': return send(res, 200, await studio.pin({ ...spot(b), layer: String(b.layer ?? ''), grow: b.grow === true }, source(b.source), gone(res)))
    case 'POST /api/reframe': return send(res, 200, await studio.reframe({ ...spot(b), fill: b.fill !== false }, source(b.source), gone(res)))
    case 'POST /api/beats': return send(res, 200, await studio.beats(String(b.asset ?? '')))
    case 'POST /api/styles/apply': { const s = await studio.applyStyle(b.id ? String(b.id) : null, b.restyle === true, source(b.source)); return send(res, 200, s ?? {}) }
    case 'POST /api/recipe': {
      const p = store.project, tall = p.settings.height > p.settings.width, d = p.settings.duration
      return send(res, 200, await store.using(async () => { const recipe = await studio.recipe(gone(res)), times = moments(beatsOf(p).map(b => b.at), 0, d, tall ? 24 : 20); return { recipe, times, picture: await contactSheet(await stills(p, times, tall ? 200 : 320), times, tall ? 8 : 5, p.settings.height / p.settings.width) } }))
    }
    case 'POST /api/styles/save': {
      const name = String(b.name ?? '').trim().slice(0, 80); if (!name) throw new EditError('Give the style a name.')
      const from = b.reference ? await references.study(String(b.reference)) : undefined, tokens = b.tokens && typeof b.tokens === 'object' ? b.tokens as object : undefined
      if (tokens) shaped(tokensSchema, { ...PLAIN, ...tokens, colors: { ...PLAIN.colors, ...(tokens as { colors?: object }).colors } })
      return send(res, 200, await store.using(() => studio.saveStyle({ name, about: String(b.about ?? '').slice(0, 300), playbook: String(b.playbook ?? '').slice(0, 40000), tokens, from }, times => stills(store.project, times, store.project.settings.width >= store.project.settings.height ? 960 : 540), source(b.source))))
    }
    case 'POST /api/styles/update': {
      const was = await studio.styles.find(b.id); if (!was.mine) throw new EditError('That style comes with the app, so it can\'t be changed. Save one of your own.')
      const s = await studio.styles.save({ id: was.id, name: String(b.name ?? was.name).trim().slice(0, 80) || was.name, about: String(b.about ?? was.about).slice(0, 300), tokens: b.tokens ? shaped(tokensSchema, b.tokens) : was.tokens, audio: b.audio ? shaped(styleSoundSchema, b.audio) : was.audio, playbook: typeof b.playbook === 'string' ? b.playbook.slice(0, 40000) : was.playbook })
      if (store.project.settings.style?.id === was.id) await studio.applyStyle(s.id, false, 'you')
      return send(res, 200, s)
    }
    case 'POST /api/styles/delete': await studio.styles.remove(b.id); return send(res, 200, {})
    case 'POST /api/transcript': return send(res, 200, { lines: await speech.lines(String(b.language ?? '')) })
    case 'POST /api/captions': return send(res, 200, await speech.caption(String(b.language ?? ''), looks(b.look), source(b.source)))
    case 'POST /api/sound/key': {
      const key = String(b.key ?? '')
      await sound.connect(key)
      // The desktop app keeps the key in the system's protected storage and answers with "keySaved".
      process.send?.({ saveKey: key.trim() }); return send(res, 200, {})
    }
    case 'POST /api/sound/forget': sound.forget(); process.send?.({ saveKey: null }); return send(res, 200, {})
    case 'POST /api/sound/refresh': try { await sound.refresh() } catch (e) { throw new EditError((e as Error).message) } return send(res, 200, {})
    case 'POST /api/sound/prefs': await sound.setPrefs(b); return send(res, 200, {})
    case 'POST /api/sound/generate': {
      const items = (Array.isArray(b.items) ? b.items.slice(0, 30) : []).map(soundItem)
      if (!items.length) throw new EditError('There is nothing to generate.')
      return send(res, 200, await sound.generate(items, String(b.label || 'Add sound').slice(0, 120), source(b.source)))
    }
    case 'POST /api/sound/place': {
      const items = (Array.isArray(b.items) ? b.items.slice(0, 50) : []).map((i: Record<string, unknown>) => ({ id: String(i?.id ?? ''), at: places(i?.at) }))
      if (!items.length) throw new EditError('Choose a sound first.')
      return send(res, 200, await sound.place(items, String(b.label || 'Add sound').slice(0, 120), source(b.source)))
    }
    case 'POST /api/sound/code': {
      const items = (Array.isArray(b.items) ? b.items.slice(0, 30) : []).map((i: Record<string, unknown>) => ({ name: String(i?.name ?? ''), text: String(i?.text ?? ''), kind: i?.kind === 'music' ? 'music' as const : 'effect' as const, recipe: i?.recipe, at: places(i?.at) }))
      if (!items.length) throw new EditError('Describe a sound to make first.')
      return send(res, 200, await sound.code(items, String(b.label || 'Add sound').slice(0, 120), source(b.source)))
    }
    case 'POST /api/sound/compose': {
      const maker = MAKERS.find(m => m[0] === b.maker && m[0] !== 'elevenlabs')?.[0]
      if (!maker) throw new EditError('Choose Claude, ChatGPT or the local model.')
      const seconds = b.seconds === undefined || b.seconds === null ? undefined : Number(b.seconds)
      return send(res, 200, await composer.make(maker, { kind: b.kind === 'music' ? 'music' : 'effect', text: String(b.text ?? '').slice(0, 4000), seconds, loop: b.loop === true }, places(b.at), String(b.label || 'Add sound').slice(0, 120)))
    }
    case 'POST /api/sound/save': return send(res, 200, await sound.save(b.assetId))
    case 'POST /api/sound/unsave': await sound.unsave(b.id); return send(res, 200, {})
    case 'POST /api/assistant/usage': await helper().readUsage(5000); return send(res, 200, {})
    case 'POST /api/assistant/set-up': void assistant.setUp(); return send(res, 200, {})
    case 'POST /api/menu': await askDesktop('menu', 'app'); return send(res, 200, {})
    case 'POST /api/update':
      // Betas are turned off first, or the next check would bring one straight back.
      if (b.do === 'back') await change({ betas: false }, false)
      await askDesktop('update', b.do === 'install' || b.do === 'back' ? b.do : channel()); return send(res, 200, {})
    case 'POST /api/assistant/check': await helper().check(); return send(res, 200, {})
    case 'POST /api/assistant/sign-in': await helper().signIn(); return send(res, 200, {})
    case 'POST /api/chatgpt/check': await gpt.check(); return send(res, 200, {})
    case 'POST /api/chatgpt/sign-in': await gpt.signIn(); return send(res, 200, {})
    case 'POST /api/chatgpt/cancel': await gpt.cancelSignIn(); return send(res, 200, {})
    case 'POST /api/chatgpt/sign-out': await gpt.signOut(); return send(res, 200, {})
    case 'POST /api/image': {
      const prompt = String(b.prompt ?? '').trim().slice(0, 4000), shape = b.shape === 'tall' || b.shape === 'square' ? b.shape : 'wide'
      if (!prompt) throw new EditError('Describe the image first.')
      if (source(b.source) === 'claude' && !app.aiImages) throw new EditError('The user has turned off image generation for the assistant. Draw it with create_visual instead.')
      if (store.locked) settled()
      const file = await gpt.image(prompt, { shape, transparent: b.transparent === true }).catch(e => { throw new EditError((e as Error).message) })
      try { return send(res, 200, await store.importFile(file, `${safeName(String(b.name || prompt.split(/\s+/).slice(0, 6).join(' ')).slice(0, 60), 'Image')}.png`)) } finally { await rm(file, { force: true }).catch(() => {}) }
    }
    case 'POST /api/assistant/stop': halt(); return send(res, 200, {})
    case 'POST /api/assistant/new': halt(); helper().reset(); work.clear(); named.clear(); return send(res, 200, {})
    case 'POST /api/assistant/tasks': work.setTasks((Array.isArray(b.tasks) ? b.tasks.slice(0, 20) : []).map((t): Task => ({ text: String(t?.text ?? '').slice(0, 100), state: t?.state === 'done' || t?.state === 'doing' ? t.state : 'todo' }))); return send(res, 200, {})
    case 'POST /api/assistant/ask': {
      if (!working()) throw new EditError('There is no request to ask about.')
      const wait = work.ask({ text: String(b.question ?? '').slice(0, 300), many: b.many === true, options: (Array.isArray(b.options) ? b.options.slice(0, 6) : []).map(o => ({ label: String(o?.label ?? '').slice(0, 60), detail: String(o?.detail ?? '').slice(0, 140) })) }), id = work.question!.id
      void askDesktop('attention', 'question')
      // If the assistant goes away, its question goes too.
      res.on('close', () => { if (work.question?.id === id) work.drop() })
      return send(res, 200, { answer: await wait })
    }
    case 'POST /api/assistant/answer': sitesIn(String(b.text ?? '')).forEach(s => named.add(s)); if (!work.answer(String(b.id), String(b.text ?? '').trim().slice(0, 2000) || 'Use your own judgment.')) throw new EditError('That question is no longer open.'); return send(res, 200, {})
    case 'POST /api/apps/seen': visit(String(b.app ?? 'Another app').slice(0, 60), String(b.step ?? '').slice(0, 120)); return send(res, 200, {})
    case 'POST /api/apps/connect': {
      const { done, failed } = await connectApp(String(b.id), b.remove === true ? null : entry()).catch(e => { throw new EditError(e.message) })
      if (failed.length) throw new EditError(`This settings file could not be read, so it was left alone: ${failed.join(', ')}. Add the setup below by hand.`)
      return send(res, 200, { done })
    }
    case 'POST /api/record/sources': { const list = await askDesktop('sources', 'all'); return send(res, 200, list ?? { desktop: false, sources: [] }) }
    case 'POST /api/record/settings': await askDesktop('screen-settings', 'all'); return send(res, 200, {})
    case 'POST /api/record/start': return send(res, 200, { ok: await askDesktop('record', String(b.id ?? 'none')) === true })
    case 'POST /api/record/stop': return send(res, 200, await askDesktop('recorded', 'all') ?? { mouse: [], area: null })
    case 'POST /api/assistant/model': if (app.provider === 'local') { await change({ localWriter: String(b.model ?? '') }); return send(res, 200, {}) } { const other = app.provider === 'chatgpt', model = String(b.model ?? (other ? app.gptModel : app.model)); await change({ [other ? 'gptModel' : 'model']: model, ...(typeof b.effort === 'string' ? { levels: { ...app.levels, [`${app.provider}:${model}`]: b.effort } } : {}) }) } return send(res, 200, {})
    case 'POST /api/assistant/continue':
    case 'POST /api/assistant/send': {
      if (working()) throw new EditError('The assistant is still working. Wait for it to finish, or stop it first.')
      const again = at.endsWith('continue'), where = () => scene(b)
      if (again && !work.request) throw new EditError('There is nothing left to finish.')
      sound.newRequest()
      if (again) { await converse(work.nudge(true), where, 'Picked up where it stopped'); return send(res, 200, {}) }
      const files = await attached.enclose((Array.isArray(b.files) ? b.files.slice(0, 10) : []).map(f => ({ id: f?.id, use: f?.use === true })))
      if (working()) throw new EditError('The assistant is still working. Wait for it to finish, or stop it first.')
      const text = String(b.text ?? '').slice(0, 20000), left = text.trim() ? work.begin(text) : []
      sitesIn(text).forEach(s => named.add(s))
      await converse(text, () => ({ ...scene(b), before: left.length ? `An earlier request was cut off with these steps left: ${left.join('; ')}. If the message below is about that work, call set_tasks with what is left and finish it.` : '' }), '', files)
      return send(res, 200, {})
    }
    case 'POST /api/export': await startExport(b); return send(res, 200, exporting)
    case 'POST /api/export/cancel': void cancelExport(); return send(res, 200, exporting)
    case 'POST /api/export/reveal': await exportsReady(); openIt(EXPORTS); return send(res, 200, {})
  }
  send(res, 404, { error: 'Not found' })
}
/** What the person has selected and where they are, as the assistant is told it. */
function scene(b: Record<string, unknown>): Context {
  const p = store.project, l = p.layers.find(l => l.id === b.selected), q = sound.state
  return { project: p.settings.name, playhead: Number(b.playhead) || 0, selected: Array.isArray(b.selected) ? b.selected.slice(0, 100).join(', ').slice(0, 3000) : l ? `${l.id} (${l.type})` : String(b.selected ?? '').slice(0, 80) || 'nothing',
    sound: `${q.prefs.autoEffects ? 'add effects by default' : 'only when asked'}, ElevenLabs ${q.account === 'ready' ? 'connected' : 'not connected'}`, images: !app.aiImages ? 'turned off' : gpt.connected ? 'available' : 'not connected',
    captions: local.using('listen') ? 'ready' : 'not downloaded', helper: !app.localHelp ? 'turned off' : local.using('write') ? 'ready' : 'not downloaded' }
}
/** Which updates to look for. Until the person chooses, the desktop app decides from its own version. */
const channel = () => app.betas === null ? 'check' : app.betas ? 'betas' : 'finished'
async function change(patch: { provider?: unknown; [k: string]: unknown }, check = true) {
  if (patch.provider === 'local' && !app.localAssistant && patch.localAssistant !== true) throw new EditError('The local model is much weaker than Claude and ChatGPT. Choose Local in the Assistant panel to read the warning first.')
  if (patch.provider && patch.provider !== app.provider && working()) {
    if (patch.stop !== true) throw new EditError('The assistant is still working. Stop it before switching.')
    halt()
  }
  const theme = app.theme, betas = app.betas, saved = saveApp(patch), s = JSON.stringify({ settings: app })
  if (app.theme !== theme) void askDesktop('theme', app.theme)
  if (app.betas !== betas && check) void askDesktop('update', channel())
  useModels(); small.refresh()
  for (const c of sockets.clients) if (c.readyState === 1) c.send(s)
  tell(); await saved
}
function openIt(target: string) {
  const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [target]] as const : process.platform === 'darwin' ? ['open', [target]] as const : ['xdg-open', [target]] as const
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
}

const server = http.createServer((req, res) => {
  if (!trusted(req)) return send(res, 403, { error: 'Open the editor from this computer.' })
  route(req, res).catch(e => {
    if (!(e instanceof EditError)) console.error(e)
    if (!res.headersSent) send(res, e instanceof EditError ? 400 : 500, { error: e?.message ?? 'Something went wrong.' }); else res.destroy()
  })
})
const sockets = new WebSocketServer({ noServer: true }), filming = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 * 1024, perMessageDeflate: false })
server.on('upgrade', (req, socket, head) => {
  if (!trusted(req)) return socket.destroy()
  const at = new URL(req.url ?? '/', 'http://x')
  if (at.pathname === '/film') {
    const f = films.get(at.searchParams.get('id') ?? '')
    if (!f) return socket.destroy()
    return filming.handleUpgrade(req, socket, head, ws => { ws.on('error', () => {}); void f.connect(ws).catch(() => f.fail()) })
  }
  sockets.handleUpgrade(req, socket, head, ws => { ws.on('error', () => {}); ws.on('message', d => { if (String(d) === 'editor') editors.add(ws) }); ws.on('close', () => editors.delete(ws)); ws.send(JSON.stringify({ plugins: plugins.list })); ws.send(JSON.stringify({ settings: app })); if (update) ws.send(JSON.stringify({ update })); ws.send(JSON.stringify({ folders: folderState() })); ws.send(snapshot()); ws.send(talk()); ws.send(JSON.stringify({ sound: sound.state })); ws.send(JSON.stringify({ local: local.state })); ws.send(JSON.stringify({ reference: references.state })) })
})
const snapshot = () => JSON.stringify({ ...store.state(), exporting })
const talk = () => JSON.stringify({ assistant: { ...helper().state, busy: working(), tasks: work.tasks, group: working() ? '' : reply, question: work.question, unfinished: !working() && !!work.request && work.left.length > 0, provider: app.provider, visitors: [...visitors.values()].filter(v => Date.now() - v.at < 75000).sort((a, b) => b.at - a.at) }, chatgpt: { ...gpt.state, messages: [] } })
let telling = false
function tell() {
  if (gpt.connected ? !section('chatgpt') : section('chatgpt') && gpt.state.account === 'out' && !gpt.state.detail) void saveSection({ chatgpt: gpt.connected }).catch(() => {})
  if (telling) return
  telling = true
  setTimeout(() => { telling = false; const s = talk(); for (const c of sockets.clients) if (c.readyState === 1) c.send(s) }, 40)
}
let locals = false
function tellLocal() {
  small.refresh()
  if (locals) return
  locals = true
  setTimeout(() => { locals = false; const s = JSON.stringify({ local: local.state }); for (const c of sockets.clients) if (c.readyState === 1) c.send(s) }, 30)
}
function tellReference() { const s = JSON.stringify({ reference: references.state }); for (const c of sockets.clients) if (c.readyState === 1) c.send(s) }
let sounding = false
function tellSound() {
  if (sounding) return
  sounding = true
  setTimeout(() => { sounding = false; const s = JSON.stringify({ sound: sound.state }); for (const c of sockets.clients) if (c.readyState === 1) c.send(s) }, 15)
}
let queued = false
let conversationFor = ''
function broadcast() {
  if (queued) return
  queued = true
  setTimeout(() => { queued = false; const s = snapshot(); for (const c of sockets.clients) if (c.readyState === 1) c.send(s) }, 15)
}
store.onChange = () => {
  // A conversation is about one project, so opening another starts fresh.
  if (conversationFor && conversationFor !== store.project.id) { halt(); work.clear(); named.clear(); assistant.reset(); gpt.reset(); small.reset(); reply = ''; void attached.clear() }
  conversationFor = store.project.id
  broadcast()
}

await loadSettings(); await loadFolders(); sound.loadPrefs(); await sound.loadLibrary(); await attached.clear(); useModels(); void local.look(); void references.look()
store.held = () => exporting.status === 'running'
await plugins.load(); await store.openLatest(); await store.tidyAll()
let update: Update | null = null
// Looks shortly after opening, then a few times a day.
const look = () => { if (app.updates) void askDesktop('update', channel()) }
if (process.env.CUELIGHT_DESKTOP) { setTimeout(look, 8000).unref(); setInterval(look, 4 * 3600e3).unref() }
process.on('message', (m: { update?: Update; key?: string; keySaved?: boolean; answer?: number; value?: unknown }) => {
  // Its first word means it is listening.
  if (m?.update && !update) void askDesktop('theme', app.theme)
  if (m?.update) { update = m.update; const s = JSON.stringify({ update }); for (const c of sockets.clients) if (c.readyState === 1) c.send(s) }
  if (typeof m?.answer === 'number') { questions.get(m.answer)?.(m.value); questions.delete(m.answer) }
  if (typeof m?.key === 'string') void sound.connect(m.key, 'system', true).catch(() => {})
  if (typeof m?.keySaved === 'boolean') sound.setSaved(m.keySaved ? 'system' : 'session')
})
server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EADDRINUSE') throw e
  console.error(`Port ${PORT} is busy. Cuelight may already be running at http://localhost:${PORT}`); process.exit(1)
})
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Cuelight is running at http://localhost:${PORT}\nLeave this window open while you edit. Press Ctrl+C to stop.`)
  if (process.argv.includes('--open')) openIt(`http://localhost:${PORT}`)
  void encoders()
  // Known in advance, so Claude can offer images too. Only looked up once an account has been connected here.
  if (section('chatgpt') || app.provider === 'chatgpt') void gpt.check()
  process.send?.({ ready: PORT })
})
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, quit)
// The desktop app starts this server, and closing the app must close it too.
process.on('disconnect', quit)
setInterval(() => { if ([...visitors.values()].some(v => Date.now() - v.at > 70000 && Date.now() - v.at < 120000)) tell() }, 20000).unref()
let quits = false
function quit() { if (quits) return; quits = true; halt(); assistant.close(); gpt.close(); local.close(); references.close(); plugins.close(); void Promise.allSettled([cancelExport(), store.close(), settingsSaved()]).finally(() => process.exit(0)) }
