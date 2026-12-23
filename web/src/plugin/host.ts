/** What plugins may ask of the editor. Every request comes through here, and what a person didn't agree to is refused. */
import { useSyncExternalStore } from 'react'
import { addLayer, addPluginListener, current, edit, notify, plugins, post, select, selectAll, subscribe } from '../client.ts'
import { player } from '../player.ts'
import { optionsOf, placeOf, reads, works, type Manifest, type Plugin, type PluginField } from '../../../shared/plugins.ts'
import type { Edit } from '../../../shared/edits.ts'
import { fileOf, Sandbox } from './sandbox.ts'

export type Live = Plugin & { manifest: Manifest }
export const usePlugins = () => useSyncExternalStore(subscribe, plugins)
export const working = (list: Plugin[]) => list.filter(works)

const base64 = (b: ArrayBuffer | ArrayBufferView) => { const a = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s) }
const isBytes = (d: unknown): d is ArrayBuffer | ArrayBufferView => d instanceof ArrayBuffer || ArrayBuffer.isView(d)
let show: (id: string) => void = () => {}
export const onShowPanel = (f: typeof show) => { show = f }

/** Answers what only the window with the editor in it can. The server answers the rest. */
export async function ask(p: Plugin, what: string, args: unknown[]): Promise<unknown> {
  const now = plugins().find(x => x.id === p.id), v = current()
  if (!now || !works(now)) throw new Error('This plugin is turned off.')
  const m = now.manifest, see = () => { if (!reads(m)) throw new Error('This needs "project": true under access in plugin.json.') }, change = () => { if (!m.access.edit) throw new Error('This needs "edit": true under access in plugin.json.') }
  switch (what) {
    case 'time': return player.time
    case 'seek': return player.seek(Math.max(0, Number(args[0]) || 0))
    case 'play': return player.play()
    case 'pause': return player.pause()
    case 'selection': see(); return v?.picks ?? []
    case 'select': { see(); const ids = [args[0]].flat().map(String); return ids.length > 1 ? selectAll(ids) : select(ids[0] || null) }
    case 'notify': return notify(`${m.name}: ${String(args[0]).slice(0, 300)}`, args[1] === true)
    case 'openPanel': if (!m.panels.some(x => x.id === args[0])) throw new Error(`The plugin has no panel "${String(args[0])}".`); return show(panelKey(p.id, String(args[0])))
    case 'addLayer': change(); return addLayer({ ...args[0] as object }, player.time)
    case 'asset': return (await fileOf(now, `assets/${String(args[0])}`)).arrayBuffer()
    case 'pickFile': return pickFile(args[0] as { accept?: string })
    case 'importFile': {
      change(); const [name, data] = args, body = isBytes(data) || typeof data === 'string' ? data as BodyInit : null
      if (!body) throw new Error('importFile takes a file name and its contents.')
      const r = await fetch(`/api/assets?name=${encodeURIComponent(String(name).slice(0, 120))}`, { method: 'POST', body }), a = await r.json(); if (!r.ok) throw new Error(a.error); return a
    }
    case 'saveFile': return (await post<{ value: unknown }>('/api/plugins/ask', { id: p.id, what, args: [args[0], isBytes(args[1]) ? { base64: base64(args[1]) } : args[1]] })).value
    case 'call': if (m.script && !m.background) return run(now, 'calls', String(args[0]), args[1])
  }
  return (await post<{ value: unknown }>('/api/plugins/ask', { id: p.id, what, args })).value
}
function pickFile(o?: { accept?: string }) {
  return new Promise<{ name: string; data: ArrayBuffer } | null>(ok => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = String(o?.accept ?? ''); i.oncancel = () => ok(null)
    i.onchange = async () => { const f = i.files?.[0]; ok(f ? { name: f.name, data: await f.arrayBuffer() } : null) }; i.click()
  })
}

/** The script of each plugin, started the first time it is needed. */
const scripts = new Map<string, { box: Sandbox; rev: number }>()
function script(p: Live) {
  const had = scripts.get(p.id)
  if (had && had.rev === p.rev && !had.box.dead) return had.box
  had?.box.close(); const box = new Sandbox(p, p.manifest.script!, ask); scripts.set(p.id, { box, rev: p.rev }); return box
}
export async function run(p: Plugin, kind: string, name: string, input: unknown): Promise<unknown> {
  if (!works(p)) throw new Error('This plugin is turned off.')
  const m = p.manifest, x = kind === 'tools' ? m.tools.find(t => t.id === name) : kind === 'commands' ? m.commands.find(t => t.id === name) : undefined
  if ((x ? placeOf(m, x) : m.script ? 'script' : 'background') === 'background') return (await post<{ value: unknown }>('/api/plugins/run', { id: p.id, kind, name, input })).value
  return script(p).call(kind, name, input)
}
/** Puts the moment and the size of the picture where a ready-made list of edits asks for them. */
function fitted(v: unknown): unknown {
  const s = current()!.project.settings, words: Record<string, number> = { $playhead: Math.round(player.time * 100) / 100, $width: s.width, $height: s.height, $centerX: s.width / 2, $centerY: s.height / 2, $duration: s.duration }
  const go = (x: unknown): unknown => typeof x === 'string' && Object.hasOwn(words, x) ? words[x] : Array.isArray(x) ? x.map(go) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, go(y)])) : x
  return go(v)
}
export async function command(p: Live, id: string) {
  const c = p.manifest.commands.find(c => c.id === id)!
  if (c.panel) return show(panelKey(p.id, c.panel))
  if (c.edits) return void edit(fitted(c.edits) as Edit[], c.name)
  try { const said = await run(p, 'commands', id, { time: player.time, selection: reads(p.manifest) ? current()?.picks ?? [] : [] }); if (typeof said === 'string' && said) notify(said.slice(0, 300)) }
  catch (e) { notify(`${p.manifest.name}: ${(e as Error).message}`, true) }
}
/** Puts what a plugin draws on the timeline, or its effect on what is selected. */
export function addVisual(p: Live, id: string) {
  const v = current()!, s = v.project.settings, l = p.manifest.layers.find(x => x.id === id), use = `${p.id}/${id}`
  if (l) { const k = l.full ? 1 : Math.min(1, s.width * 0.9 / l.width, s.height * 0.9 / l.height); return void addLayer({ type: 'plugin', name: l.name, use, x: s.width / 2, y: s.height / 2, w: l.full ? s.width : Math.round(l.width * k), h: l.full ? s.height : Math.round(l.height * k), ...(l.full ? { space: 'screen' } : {}), duration: l.duration }, player.time) }
  const e = p.manifest.effects.find(x => x.id === id), on = v.project.layers.filter(x => v.picks.includes(x.id) && x.type !== 'adjust')
  if (!e) return
  if (!on.length) return notify('Select something on the timeline first, then add the effect to it.')
  void edit(on.map(x => ({ op: 'update_layer', id: x.id, patch: { filters: [...x.filters, { use, when: e.when, duration: e.duration }] } })), `Add ${e.name}`)
}

export const panelKey = (plugin: string, panel: string) => `plugin:${plugin}/${panel}`
export function panelOf(list: Plugin[], key: string) { const [, id, panel] = /^plugin:([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(key) ?? [], p = list.find(p => p.id === id); return p && works(p) ? { plugin: p, panel: p.manifest.panels.find(x => x.id === panel) } : null }

/** Everyone who hears about the playhead and the project: panels, and scripts that are running. */
type Ear = { plugin: Plugin; tell: (event: string, value: unknown) => void }
const ears = new Set<Ear>()
export const listenIn = (e: Ear) => { ears.add(e); return () => { ears.delete(e) } }
const everyone = (event: string, value: () => unknown, may: (m: Manifest) => boolean = () => true) => {
  for (const p of working(plugins())) { const s = scripts.get(p.id); if (may(p.manifest)) { if (s && !s.box.dead) s.box.tell(event, value()); for (const e of ears) if (e.plugin.id === p.id) e.tell(event, value()) } }
}
let before = { project: undefined as unknown, picks: undefined as unknown }, last = 0, playing = false
player.on(() => { if (!ears.size && !scripts.size) return; const now = performance.now(); if (playing !== player.playing) { playing = player.playing; everyone('playing', () => playing) } if (now - last < 50 && player.playing) return; last = now; everyone('time', () => player.time) })
let telling = 0
subscribe(() => {
  if (telling || !ears.size && !scripts.size) return
  telling = window.setTimeout(() => {
    telling = 0; const v = current(); if (!v) return
    if (v.project !== before.project) { before.project = v.project; everyone('project', () => v.project, reads) }
    if (v.picks !== before.picks) { before.picks = v.picks; everyone('selection', () => v.picks, reads) }
  }, 120)
})
addPluginListener({
  changed: list => { for (const [id, s] of scripts) { const p = list.find(p => p.id === id); if (!p || !works(p) || p.rev !== s.rev) { s.box.close(); scripts.delete(id) } } },
  /** The server asks this window to run something, for an assistant or for background code. */
  asked: async q => {
    const p = plugins().find(p => p.id === q.plugin), answer = (body: object) => void post('/api/plugins/answer', { n: q.n, ...body }).catch(() => {})
    try { if (!p) throw new Error('This plugin is not installed.'); const value = q.kind === 'host' ? await ask(p, q.name, Array.isArray(q.input) ? q.input : []) : await run(p, q.kind, q.name, q.input); answer({ value: value ?? null }) } catch (e) { answer({ error: (e as Error).message }) }
  },
})
export const fieldFor = (f: PluginField, files: { v: string; label: string }[]) => ({
  key: f.key, label: f.label ?? f.key[0].toUpperCase() + f.key.slice(1),
  ...(f.kind === 'number' ? f.min !== undefined && f.max !== undefined ? { kind: 'num' as const, wide: true, slide: [f.min, f.max] as [number, number], step: f.step ?? ((f.max - f.min) > 20 ? 1 : 0.01), min: f.min, max: f.max } : { kind: 'num' as const, step: f.step ?? 1, min: f.min, max: f.max }
    : f.kind === 'color' ? { kind: 'color' as const } : f.kind === 'switch' ? { kind: 'check' as const } : f.kind === 'long' ? { kind: 'area' as const, wide: true }
    : f.kind === 'choice' ? { kind: 'pick' as const, options: optionsOf(f).map(o => ({ v: o.value, label: o.label })) } : f.kind === 'picture' ? { kind: 'pick' as const, options: files } : { kind: 'text' as const, wide: true }),
})
