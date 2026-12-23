import { useSyncExternalStore } from 'react'
import { applyEdits, type Edit } from '../../shared/edits.ts'
import type { AssistantState } from '../../server/assistant.ts'
import type { Question, Task } from '../../server/work.ts'
import type { Perform } from '../../shared/record.ts'
export type Talk = AssistantState & { provider: 'claude' | 'chatgpt' | 'local' | 'other'; tasks: Task[]; question: Question | null; group: string; unfinished: boolean; visitors: { name: string; at: number; steps: { text: string; at: number }[] }[] }
export type Gpt = AssistantState & { imaging: boolean }
import { appSettingsSchema, type AppSettings } from '../../shared/settings.ts'
import type { Update } from '../../shared/update.ts'
import type { Folders } from '../../server/folders.ts'
import type { SoundState } from '../../shared/sound.ts'
import type { Asset, Project } from '../../shared/schema.ts'
import type { LocalState } from '../../shared/local.ts'

export type Exporting = { status: 'idle' | 'running' | 'done' | 'failed' | 'cancelled'; done: number; total: number; file: string; error: string; encoder: string; seconds: number }
export type Server = { project: Project; revision: number; canUndo: boolean; canRedo: boolean; log: { id: number; label: string; source: 'you' | 'claude'; group?: string }[]; saveError: string; exporting: Exporting }
export type View = Server & { connected: boolean; selected: string | null; picks: string[]; notice: { text: string; bad: boolean } | null; busy: string; tool: Tool | null; big: boolean }
/** Something the next press on the picture is for: performing a motion, or pointing at a place or a window. */
export type Tool = { kind: 'perform'; id: string; how: Perform } | { kind: 'aim'; say: string; window: boolean; not?: string; done: (at: { x: number; y: number; layer: string; screen: { x: number; y: number } }) => void }

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
export const keyName = (k: string) => (isMac ? '⌘' : 'Ctrl+') + k

let server: Server | null = null
let view: View | null = null
let draft: { edits: Edit[]; until: number } | null = null
let local = { connected: false, selected: null as string | null, picks: [] as string[], notice: null as View['notice'], busy: '', tool: null as Tool | null, big: false }
const listeners = new Set<() => void>()

function refresh() {
  if (server) {
    let project = server.project
    if (draft) {
      if (server.revision >= draft.until) draft = null
      else try { project = applyEdits(project, draft.edits) } catch { /* shown when it is saved */ }
    }
    if (local.picks.length) {
      // Something deleted or undone can't stay selected.
      const there = new Set([...project.layers, ...project.audio, ...project.camera, ...project.markers].map(x => x.id)), sure = new Set([...server.project.layers, ...server.project.audio, ...server.project.camera, ...server.project.markers].map(x => x.id))
      const picks = local.picks.filter(id => there.has(id) || sure.has(id))
      if (picks.length !== local.picks.length && picks.length) local = { ...local, picks, selected: picks.includes(local.selected ?? '') ? local.selected : picks.at(-1)! }
    }
    view = { ...server, ...local, project }
  }
  listeners.forEach(f => f())
}
export const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
export const current = () => view
let talk: Talk | null = null
export const chat = () => talk
/** White or black, whichever is easier to read on the accent colour. */
// System is Graphite or Light, whichever matches the computer, and follows along when that changes.
const dark = matchMedia('(prefers-color-scheme: dark)')
/** Panels in windows of their own wear the same colors. */
const mirrors = new Set<Document>()
export function mirrorLook(d: Document) { mirrors.add(d); applyLook(app); return () => { mirrors.delete(d) } }
function applyLook(s: AppSettings) {
  const root = document.documentElement, [r, g, b] = [1, 3, 5].map(i => { const c = parseInt(s.accent.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  root.dataset.theme = s.theme === 'system' ? dark.matches ? 'graphite' : 'light' : s.theme; root.style.setProperty('--cue', s.accent); root.style.setProperty('--on-cue', 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#1d1503' : '#ffffff')
  for (const d of mirrors) { d.documentElement.dataset.theme = root.dataset.theme; d.documentElement.style.cssText = root.style.cssText }
}
// Remembered here too, so the right colours are there before the server answers.
let app = appSettingsSchema.parse((() => { try { return JSON.parse(localStorage.getItem('look') ?? '{}') } catch { return {} } })())
applyLook(app)
dark.addEventListener('change', () => applyLook(app))
export const useApp = () => useSyncExternalStore(subscribe, () => app)
export const appSettings = () => app
function takeApp(s: AppSettings) { app = s; applyLook(app); localStorage.setItem('look', JSON.stringify(app)); listeners.forEach(f => f()) }
let gpt: Gpt | null = null
export const useGpt = () => useSyncExternalStore(subscribe, () => gpt)
let folders: Folders | null = null
let update: Update | null = null
export const useUpdate = () => useSyncExternalStore(subscribe, () => update)
export const useFolders = () => useSyncExternalStore(subscribe, () => folders)
let sending = 0
export function setApp(patch: Partial<AppSettings>) {
  takeApp({ ...app, ...patch }); sending++
  void post('/api/settings', patch).catch(e => notify(e.message, true)).finally(() => { sending-- })
}
let onboard: LocalState | null = null
export const localAI = () => onboard
let audio: SoundState | null = null
export const sounds = () => audio
export const useView = () => useSyncExternalStore(subscribe, current)

function patch(p: Partial<typeof local>) { local = { ...local, ...p }; refresh() }
export const select = (id: string | null) => patch({ selected: id, picks: id ? [id] : [], tool: null })
export const setTool = (tool: Tool | null) => patch({ tool })
export const enlarge = (big: boolean) => patch({ big })
/** Several at once. The last one is the one shown on the stage. */
export const selectAll = (ids: string[]) => patch({ selected: ids.at(-1) ?? null, picks: ids })
export const togglePick = (id: string) => selectAll(local.picks.includes(id) ? local.picks.filter(x => x !== id) : [...local.picks, id])
/** The edits that delete whatever these ids are. */
export function removals(p: Project, ids: string[]): Edit[] {
  const has = (list: { id: string }[], id: string) => list.some(x => x.id === id)
  // Sound separated from a video goes with it.
  const all = [...new Set([...ids, ...p.audio.filter(c => c.link && ids.includes(c.link)).map(c => c.id)])]
  return all.flatMap((id): Edit[] => has(p.layers, id) ? [{ op: 'remove_layer', id }] : has(p.audio, id) ? [{ op: 'remove_audio', id }] : has(p.camera, id) ? [{ op: 'remove_camera', id }] : has(p.markers, id) ? [{ op: 'remove_marker', id }] : [])
}
/** Moves everything after the deleted clips earlier, by the time they took up. */
function closeGaps(p: Project, ids: string[]): Edit[] {
  const at = [...p.layers, ...p.audio].filter(x => ids.includes(x.id)).map(x => [x.start, x.start + x.duration]).sort((a, b) => a[0] - b[0]), gaps: number[][] = []
  for (const [a, b] of at) { const last = gaps.at(-1); if (last && a <= last[1] + 0.001) last[1] = Math.max(last[1], b); else gaps.push([a, b]) }
  if (gaps.reduce((n, [a, b]) => n + b - a, 0) > p.settings.duration - 0.1) return []
  return gaps.reverse().map(([a, b]) => ({ op: 'shift_time', from: Math.max(0, Math.round((b - 0.0005) * 1e4) / 1e4), by: -Math.round((b - a) * 1e4) / 1e4 }))
}
export function removePicked(close = false) {
  const v = view, edits = v ? removals(v.project, v.picks) : []
  if (!v || !edits.length) return
  const gone = edits.length === 1 ? 'Delete' : `Delete ${edits.length} items`
  select(null); void edit(close ? [...edits, ...closeGaps(v.project, v.picks)] : edits, close ? `${gone} and close the gap` : gone)
}
export function duplicatePicked() {
  const v = view!, ids = v.picks.filter(id => v.project.layers.some(l => l.id === id))
  if (ids.length) void edit(ids.map(id => ({ op: 'duplicate_layer', id })), ids.length === 1 ? 'Duplicate' : `Duplicate ${ids.length} items`)
}
let timer = 0
export function notify(text: string, bad = false) { clearTimeout(timer); patch({ notice: { text, bad } }); timer = window.setTimeout(() => patch({ notice: null }), bad ? 9000 : 3500) }
export const dismiss = () => patch({ notice: null })

export function connect() {
  const ws = new WebSocket(`ws://${location.host}/`)
  ws.onmessage = e => {
    const data = JSON.parse(e.data)
    if (data.assistant) { talk = data.assistant; gpt = data.chatgpt; listeners.forEach(f => f()); return }
    if (data.settings) { if (!sending) takeApp(data.settings); return }
    if (data.update) { update = data.update; listeners.forEach(f => f()); return }
    if (data.folders) { folders = data.folders; listeners.forEach(f => f()); return }
    if (data.local) { onboard = data.local; listeners.forEach(f => f()); return }
    if (data.sound) { audio = data.sound; listeners.forEach(f => f()); return }
    if (!data.project) return
    server = data; local.connected = true; refresh() }
  ws.onclose = () => { patch({ connected: false }); setTimeout(connect, 1000) }
}
export async function post<T = unknown>(path: string, body: object = {}): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { throw new Error('Cuelight is not responding. Quit it and open it again.') })
  const data = await r.json()
  if (!r.ok) throw new Error(data.error)
  return data
}
/** Shows edits at once without saving them, for while something is being dragged. */
export function preview(edits: Edit[] | null) { draft = edits && { edits, until: Infinity }; refresh() }
export async function edit(edits: Edit[], label: string) {
  const mine = draft = { edits, until: Infinity as number }
  refresh()
  try {
    const { revision } = await post<{ revision: number }>('/api/edit', { edits, label, source: 'you' })
    mine.until = revision
  } catch (e) { if (draft === mine) draft = null; notify((e as Error).message, true) }
  refresh()
}
export const undo = () => post('/api/undo').catch(e => notify(e.message, true))
export const redo = () => post('/api/redo').catch(e => notify(e.message, true))

export async function importFiles(files: Iterable<File>): Promise<Asset[]> {
  const done: Asset[] = []
  for (const f of files) {
    patch({ busy: `Importing ${f.name}` })
    try {
      const r = await fetch(`/api/assets?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f }), data = await r.json()
      if (!r.ok) throw new Error(data.error)
      done.push(data)
    } catch (e) { notify((e as Error).message, true) }
  }
  patch({ busy: '' })
  return done
}
const fresh = () => Math.random().toString(36).slice(2, 7)
/** Puts a file on the timeline as the right kind of thing. */
export function placeAsset(a: Asset, at: number, more: Record<string, unknown> = {}) {
  const p = view!.project, id = `${a.kind}-${fresh()}`, name = a.name.replace(/\.\w+$/, '')
  if (a.kind === 'audio') return edit([{ op: 'add_audio', clip: { id, assetId: a.id, start: at, ...more } }], `Add ${name}`).then(() => select(id))
  const { width: W, height: H } = p.settings, k = Math.min(W * 0.62 / (a.width ?? 960), H * 0.68 / (a.height ?? 540), a.kind === 'image' ? 1 : 9)
  const w = Math.round((a.width ?? 960) * k), h = Math.round((a.height ?? 540) * k)
  const layer = a.kind === 'image' ? { type: 'image', w, h, duration: 5 } : { type: 'video', w, h: h + 48, duration: Math.max(0.1, a.duration ?? 5), title: name }
  return addLayer({ ...layer, id, name, assetId: a.id, enter: { preset: 'pop' } }, at)
}
export function addLayer(layer: Record<string, unknown>, at: number) {
  const id = String(layer.id ?? `${layer.type}-${fresh()}`), p = view!.project
  const cursorTop = p.layers.at(-1)?.type === 'cursor' && layer.type !== 'cursor' ? p.layers.length - 1 : undefined
  return edit([{ op: 'add_layer', layer: { start: Math.round(at * 100) / 100, ...layer, id }, index: cursorTop }], `Add ${layer.name || layer.type}`).then(() => select(id))
}
