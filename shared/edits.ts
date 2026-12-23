import { z } from 'zod'
import {
  audioSchema, cameraMoveSchema, FORMAT, layerSchema, LAYER_TYPES, markerSchema, projectSchema, settingsSchema,
  type Layer, type LayerOf, type Project,
} from './schema.ts'
import { draggedBy, endOf } from './motion.ts'

const rec = z.record(z.string(), z.unknown())
const ref = z.string()

/** The only way a project changes. The editor and Claude both go through applyEdits. */
export const editSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('set_project'), patch: rec.describe('any of name, width, height, quality, fps, duration, background, desktop, seed') }),
  z.strictObject({ op: z.literal('add_layer'), layer: rec.describe('needs type; give an id if later edits refer to it'), index: z.number().int().min(0).optional().describe('stacking position; default is on top') }),
  z.strictObject({ op: z.literal('update_layer'), id: ref, patch: rec.describe('only the properties to change; lists are replaced whole') }),
  z.strictObject({ op: z.literal('remove_layer'), id: ref }),
  z.strictObject({ op: z.literal('duplicate_layer'), id: ref, newId: ref.optional(), start: z.number().min(0).optional() }),
  z.strictObject({ op: z.literal('split_layer'), id: ref, at: z.number().describe('timeline seconds'), newId: ref.optional() }),
  z.strictObject({ op: z.literal('reorder_layer'), id: ref, index: z.number().int().min(0) }),
  z.strictObject({ op: z.literal('add_camera'), move: rec }),
  z.strictObject({ op: z.literal('update_camera'), id: ref, patch: rec }),
  z.strictObject({ op: z.literal('remove_camera'), id: ref }),
  z.strictObject({ op: z.literal('add_audio'), clip: rec.describe('needs assetId') }),
  z.strictObject({ op: z.literal('update_audio'), id: ref, patch: rec }),
  z.strictObject({ op: z.literal('remove_audio'), id: ref }),
  z.strictObject({ op: z.literal('split_audio'), id: ref, at: z.number(), newId: ref.optional() }),
  z.strictObject({ op: z.literal('add_marker'), marker: rec }),
  z.strictObject({ op: z.literal('update_marker'), id: ref, patch: rec }),
  z.strictObject({ op: z.literal('remove_marker'), id: ref }),
  z.strictObject({ op: z.literal('remove_asset'), id: ref.describe('deletes an imported file and every clip that uses it') }),
  z.strictObject({ op: z.literal('shift_time'), from: z.number().min(0), by: z.number().describe('moves everything that starts at or after "from", and the later jobs of a mouse layer that spans it; also changes the project length') }),
])
export type Edit = z.infer<typeof editSchema>

export class EditError extends Error {}

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value)
  if (r.success) return r.data
  throw new EditError(`${what}: ` + r.error.issues.slice(0, 6).map(i => `${i.path.join('.') || 'value'} - ${i.message}`).join('; '))
}

const round = (n: number) => Math.round(n * 1e4) / 1e4

export function newProject(id: string, name = 'Untitled'): Project {
  return { version: FORMAT, id, settings: settingsSchema.parse({ name }), layers: [], camera: [], audio: [], markers: [], assets: [] }
}

type Saved = Record<string, unknown> & { version?: unknown; settings?: Record<string, unknown> }
/** What each format needs to become the next one. A project made long ago goes through all of them in turn. */
const STEPS: Record<number, (p: Saved) => Saved> = {
  // Before this, a project was always as large as its own coordinates.
  1: p => { const s = p.settings ?? {}, w = Number(s.width ?? 1920), h = Number(s.height ?? 1080); return { ...p, settings: { ...s, quality: Math.min(w, h, 4320) } } },
}
export const formatOf = (value: unknown) => { const v = (value as Saved | null)?.version; return typeof v === 'number' ? v : 0 }
export function upgrade(value: unknown): unknown {
  let p = value as Saved
  if (formatOf(p) > FORMAT) throw new EditError('This project was made with a newer version of Cuelight. Update Cuelight to open it.')
  for (let v = formatOf(p); v < FORMAT && STEPS[v]; v++) p = { ...STEPS[v](p), version: v + 1 }
  return p
}

export function parseProject(value: unknown): Project {
  return parse(projectSchema, upgrade(value), 'This project file is not valid')
}

function freeId(p: Project, stem: string) {
  const used = new Set([...p.layers, ...p.camera, ...p.audio, ...p.markers].map(x => x.id))
  let n = 1
  while (used.has(`${stem}-${n}`)) n++
  return `${stem}-${n}`
}
function claimId(p: Project, wanted: unknown, stem: string): string {
  if (wanted === undefined || wanted === '') return freeId(p, stem)
  if ([...p.layers, ...p.camera, ...p.audio, ...p.markers].some(x => x.id === wanted)) throw new EditError(`the id "${wanted}" is already used`)
  return String(wanted)
}
function find<T extends { id: string }>(list: T[], id: string, what: string): number {
  const i = list.findIndex(x => x.id === id)
  if (i < 0) throw new EditError(`there is no ${what} "${id}". Existing: ${list.map(x => x.id).join(', ') || 'none'}`)
  return i
}
const replace = <T,>(list: T[], i: number, ...items: T[]) => [...list.slice(0, i), ...items, ...list.slice(i + 1)]

function checkAssets(p: Project, l: Layer) {
  const need = (assetId: string) => {
    if (!assetId) return
    const a = p.assets.find(a => a.id === assetId)
    if (!a) throw new EditError(`there is no asset "${assetId}"`)
    if (a.kind !== 'image') throw new EditError(`asset "${assetId}" is not an image`)
  }
  if (l.type === 'image') need(l.assetId)
  if (l.type === 'video' && l.assetId && !p.assets.some(a => a.id === l.assetId && a.kind === 'video')) throw new EditError(`there is no video asset "${l.assetId}"`)
  if (l.type === 'cursor') for (const m of l.moves) {
    if ((m.action === 'drag' || m.action === 'close') && !m.target) throw new EditError(`a cursor ${m.action} needs a target layer id`)
    if (m.target && !p.layers.some(x => x.id === m.target && x.type !== 'cursor')) throw new EditError(`the cursor's target "${m.target}" does not exist; add that layer first`)
  }
  if (l.type === 'browser') l.blocks.forEach(b => need(b.assetId))
}

/** Where a file is used: whole clips, and pictures inside something else. */
export function assetUses(p: Project, id: string) {
  const layers = p.layers.filter(l => (l.type === 'image' || l.type === 'video') && l.assetId === id), audio = p.audio.filter(a => a.assetId === id)
  const inside = p.layers.filter(l => l.type === 'browser' && l.blocks.some(b => b.assetId === id)).length + (p.settings.background.assetId === id ? 1 : 0)
  return { layers, audio, inside, clips: layers.length + audio.length }
}

/** A recorded mouse whose recording is deleted moves to the other half of it, or keeps the places it had on screen. */
function leave(c: LayerOf<'cursor'>, old: Layer, rest: Layer[]): Layer {
  const f = c.over!, half = old.type === 'video' && rest.find(l => l.type === 'video' && l.assetId === old.assetId)
  if (half) return { ...c, over: { ...f, id: half.id } }
  if (!('w' in old)) return { ...c, over: null }
  const kx = old.w * old.scale / f.w, ky = old.h * old.scale / f.h, put = <T extends { x: number; y: number }>(v: T) => ({ ...v, x: round(old.x + (v.x - f.x) * kx), y: round(old.y + (v.y - f.y) * ky) })
  return { ...put(c), size: Math.min(400, Math.max(8, c.size * kx)), moves: c.moves.map(put), over: null }
}

function applyOne(p: Project, e: Edit): Project {
  switch (e.op) {
    case 'set_project': {
      const patch = { ...e.patch } as Record<string, unknown>
      for (const k of ['background', 'desktop'] as const)
        if (patch[k] && typeof patch[k] === 'object') patch[k] = { ...p.settings[k], ...patch[k] as object }
      // Asking for a canvas of 3840 x 2160 has to give a 4K video, while turning a 4K project on its side has to keep it one.
      const short = (s: Record<string, unknown>) => Math.min(Number(s.width), Number(s.height)), next = { ...p.settings, ...patch }
      if (patch.quality === undefined && short(next) !== short(p.settings)) patch.quality = Math.min(4320, short(next))
      const settings = parse(settingsSchema, { ...p.settings, ...patch }, 'project settings')
      const bg = settings.background.assetId
      if (bg && !p.assets.some(a => a.id === bg && a.kind === 'image')) throw new EditError(`there is no image asset "${bg}"`)
      return { ...p, settings }
    }
    case 'add_layer': {
      const type = String(e.layer.type)
      if (!(LAYER_TYPES as readonly string[]).includes(type)) throw new EditError(`layer type must be one of ${LAYER_TYPES.join(', ')}`)
      const layer = parse(layerSchema, {
        x: p.settings.width / 2, y: p.settings.height / 2, ...e.layer, id: claimId(p, e.layer.id, type),
      }, `new ${type} layer`)
      checkAssets(p, layer)
      const at = Math.min(e.index ?? p.layers.length, p.layers.length)
      return { ...p, layers: [...p.layers.slice(0, at), layer, ...p.layers.slice(at)] }
    }
    case 'update_layer': {
      const i = find(p.layers, e.id, 'layer'), old = p.layers[i]
      if (('id' in e.patch && e.patch.id !== old.id) || ('type' in e.patch && e.patch.type !== old.type)) throw new EditError('a layer\'s id and type cannot change')
      const layer = parse(layerSchema, { ...old, ...e.patch }, `layer "${e.id}"`)
      checkAssets(p, layer)
      return { ...p, layers: replace(p.layers, i, layer) }
    }
    case 'remove_layer': {
      const layers = replace(p.layers, find(p.layers, e.id, 'layer'))
      const old = p.layers.find(l => l.id === e.id)!
      return { ...p, layers: layers.map(l => {
        if (l.type !== 'cursor') return l
        const next = l.moves.some(m => m.target === e.id) ? { ...l, moves: l.moves.filter(m => m.target !== e.id) } : l
        return next.over?.id === e.id ? leave(next, old, layers) : next
      }) }
    }
    case 'duplicate_layer': {
      const i = find(p.layers, e.id, 'layer'), old = p.layers[i]
      const copy = { ...structuredClone(old), id: claimId(p, e.newId, old.type), start: e.start ?? old.start }
      return { ...p, layers: [...p.layers.slice(0, i + 1), parse(layerSchema, copy, 'copy'), ...p.layers.slice(i + 1)] }
    }
    case 'split_layer': {
      const i = find(p.layers, e.id, 'layer'), l = p.layers[i], cut = round(e.at - l.start)
      if (cut < 0.05 || cut > l.duration - 0.05) throw new EditError(`${e.at}s is not inside layer "${e.id}" (${l.start}s to ${round(l.start + l.duration)}s)`)
      if (endOf(p, l) <= e.at) throw new EditError(`the mouse has already closed layer "${e.id}" by ${e.at}s`)
      // The second half begins where the mouse had carried the window, and takes over the jobs still to come.
      const gone = draggedBy(p, l.id, e.at), id = claimId(p, e.newId, l.type), by = { x: gone.x, y: gone.y } as Record<string, number>
      const a = { ...l, duration: cut, exit: { ...l.exit, preset: 'none' as const } }
      const b = { ...structuredClone(l), id, start: round(e.at), trim: round(l.trim + cut), duration: round(l.duration - cut), enter: { ...l.enter, preset: 'none' as const },
        x: round(l.x + gone.x), y: round(l.y + gone.y), animations: l.animations.map(m => by[m.prop] ? { ...m, to: round(m.to + by[m.prop]) } : m) }
      const layers = replace<Layer>(p.layers, i, a, parse(layerSchema, b, 'second half'))
      return { ...p, layers: layers.map(c => c.type !== 'cursor' || !c.moves.some(m => m.target === l.id) ? c : { ...c, moves: c.moves.map(m => {
        const at = c.start - c.trim + m.at
        return m.target === l.id && (m.action === 'drag' ? at : at + m.duration) >= e.at ? { ...m, target: id } : m
      }) }) }
    }
    case 'reorder_layer': {
      const i = find(p.layers, e.id, 'layer'), rest = replace(p.layers, i)
      const at = Math.min(e.index, rest.length)
      return { ...p, layers: [...rest.slice(0, at), p.layers[i], ...rest.slice(at)] }
    }
    case 'add_camera': {
      const move = parse(cameraMoveSchema, { x: p.settings.width / 2, y: p.settings.height / 2, ...e.move, id: claimId(p, e.move.id, 'camera') }, 'camera move')
      return { ...p, camera: [...p.camera, move].sort((a, b) => a.at - b.at) }
    }
    case 'update_camera': {
      const i = find(p.camera, e.id, 'camera move')
      return { ...p, camera: replace(p.camera, i, parse(cameraMoveSchema, { ...p.camera[i], ...e.patch, id: e.id }, `camera move "${e.id}"`)).sort((a, b) => a.at - b.at) }
    }
    case 'remove_camera': return { ...p, camera: replace(p.camera, find(p.camera, e.id, 'camera move')) }
    case 'add_audio': {
      const asset = p.assets.find(a => a.id === e.clip.assetId && a.kind === 'audio')
      if (!asset) throw new EditError(`there is no audio asset "${e.clip.assetId}"`)
      const offset = Number(e.clip.offset ?? 0)
      const clip = parse(audioSchema, { name: asset.name, duration: Math.max(0.05, (asset.duration ?? 5) - offset), ...e.clip, id: claimId(p, e.clip.id, 'audio') }, 'audio clip')
      return { ...p, audio: [...p.audio, clip] }
    }
    case 'update_audio': {
      const i = find(p.audio, e.id, 'audio clip')
      const clip = parse(audioSchema, { ...p.audio[i], ...e.patch, id: e.id }, `audio clip "${e.id}"`)
      if (!p.assets.some(a => a.id === clip.assetId && a.kind === 'audio')) throw new EditError(`there is no audio asset "${clip.assetId}"`)
      return { ...p, audio: replace(p.audio, i, clip) }
    }
    case 'remove_audio': return { ...p, audio: replace(p.audio, find(p.audio, e.id, 'audio clip')) }
    case 'split_audio': {
      const i = find(p.audio, e.id, 'audio clip'), c = p.audio[i], cut = round(e.at - c.start)
      if (cut < 0.05 || cut > c.duration - 0.05) throw new EditError(`${e.at}s is not inside audio clip "${e.id}"`)
      return { ...p, audio: replace(p.audio, i, { ...c, duration: cut, fadeOut: 0 },
        parse(audioSchema, { ...c, id: claimId(p, e.newId, 'audio'), start: round(e.at), offset: round(c.offset + cut), duration: round(c.duration - cut), fadeIn: 0 }, 'second half')) }
    }
    case 'add_marker': return { ...p, markers: [...p.markers, parse(markerSchema, { ...e.marker, id: claimId(p, e.marker.id, 'marker') }, 'marker')].sort((a, b) => a.at - b.at) }
    case 'update_marker': {
      const i = find(p.markers, e.id, 'marker')
      return { ...p, markers: replace(p.markers, i, parse(markerSchema, { ...p.markers[i], ...e.patch, id: e.id }, 'marker')).sort((a, b) => a.at - b.at) }
    }
    case 'remove_marker': return { ...p, markers: replace(p.markers, find(p.markers, e.id, 'marker')) }
    case 'remove_asset': {
      if (!p.assets.some(a => a.id === e.id)) throw new EditError(`there is no asset "${e.id}"`)
      const uses = assetUses(p, e.id), left = uses.layers.reduce((q, l) => applyOne(q, { op: 'remove_layer', id: l.id }), p), bg = p.settings.background
      return { ...left, assets: p.assets.filter(a => a.id !== e.id), audio: p.audio.filter(a => a.assetId !== e.id),
        settings: bg.assetId === e.id ? { ...p.settings, background: { ...bg, assetId: '' } } : p.settings,
        layers: left.layers.map(l => l.type === 'browser' && l.blocks.some(b => b.assetId === e.id) ? { ...l, blocks: l.blocks.map(b => b.assetId === e.id ? { ...b, assetId: '' } : b) } : l) }
    }
    case 'shift_time': {
      const move = (t: number) => t >= e.from ? Math.max(0, round(t + e.by)) : t
      return {
        ...p,
        settings: parse(settingsSchema, { ...p.settings, duration: round(p.settings.duration + e.by) }, 'project length'),
        layers: p.layers.map(l => {
          if (l.type !== 'cursor' || l.over || l.start >= e.from || l.start + l.duration <= e.from) return { ...l, start: move(l.start) }
          // One mouse usually works through the whole video, so its later jobs stay with the windows they are for.
          const shift = l.start - l.trim, later = (a: number) => round(Math.max(0, move(a + shift) - shift)), timed = <T extends { at: number }>(list: T[]) => list.map(x => ({ ...x, at: later(x.at) }))
          return { ...l, duration: round(Math.max(0.05, l.duration + e.by)), moves: timed(l.moves).sort((a, b) => a.at - b.at), animations: timed(l.animations), effects: timed(l.effects) }
        }),
        audio: p.audio.map(c => ({ ...c, start: move(c.start) })),
        camera: p.camera.map(c => ({ ...c, at: move(c.at) })).sort((a, b) => a.at - b.at),
        markers: p.markers.map(m => ({ ...m, at: move(m.at) })).sort((a, b) => a.at - b.at),
      }
    }
  }
}

/** Applies every edit or none of them. */
export function applyEdits(project: Project, edits: unknown[]): Project {
  let p = project
  edits.forEach((raw, i) => {
    try { p = applyOne(p, parse(editSchema, raw, 'edit') as Edit) }
    catch (err) {
      if (err instanceof EditError) throw new EditError(`Edit ${i + 1} of ${edits.length} failed, so nothing was changed. ${err.message}`)
      throw err
    }
  })
  return p
}
