import { z } from 'zod'
import {
  audioSchema, cameraMoveSchema, FORMAT, layerSchema, LAYER_TYPES, markerSchema, projectSchema, settingsSchema, trackSchema,
  type AudioClip, type Layer, type LayerOf, type Project,
} from './schema.ts'
import { stack } from './lanes.ts'
import { groups, reword } from './words.ts'
import { draggedBy, endOf, poseAt } from './motion.ts'
import { fileAt } from './ramp.ts'
import { settle } from './tracks.ts'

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
  z.strictObject({ op: z.literal('caption_text'), id: ref, at: z.number().describe('timeline seconds at which the caption is showing'), text: z.string().max(500).describe('what that caption should say; empty removes it') }),
  z.strictObject({ op: z.literal('add_camera'), move: rec }),
  z.strictObject({ op: z.literal('update_camera'), id: ref, patch: rec }),
  z.strictObject({ op: z.literal('remove_camera'), id: ref }),
  z.strictObject({ op: z.literal('add_audio'), clip: rec.describe('needs assetId') }),
  z.strictObject({ op: z.literal('update_audio'), id: ref, patch: rec }),
  z.strictObject({ op: z.literal('remove_audio'), id: ref }),
  z.strictObject({ op: z.literal('split_audio'), id: ref, at: z.number(), newId: ref.optional() }),
  z.strictObject({ op: z.literal('detach_audio'), id: ref.describe('a video layer: puts its sound on a track of its own, linked to it'), newId: ref.optional() }),
  z.strictObject({ op: z.literal('attach_audio'), id: ref.describe('a video layer: puts separated sound back into it') }),
  z.strictObject({ op: z.literal('add_track'), track: rec.describe('kind video or audio, and a name; stays even when empty'), index: z.number().int().min(0).optional().describe('position among tracks of its kind; picture tracks count from the bottom') }),
  z.strictObject({ op: z.literal('update_track'), id: ref, patch: rec.describe('any of name, muted, hidden, locked') }),
  z.strictObject({ op: z.literal('move_track'), id: ref, index: z.number().int().min(0) }),
  z.strictObject({ op: z.literal('remove_track'), id: ref.describe('also removes every clip on it') }),
  z.strictObject({ op: z.literal('add_marker'), marker: rec }),
  z.strictObject({ op: z.literal('update_marker'), id: ref, patch: rec }),
  z.strictObject({ op: z.literal('remove_marker'), id: ref }),
  z.strictObject({ op: z.literal('remove_asset'), id: ref.describe('deletes an imported file and every clip that uses it') }),
  z.strictObject({ op: z.literal('cut_time'), from: z.number().min(0), to: z.number().min(0) }),
  z.strictObject({ op: z.literal('move_time'), from: z.number().min(0), to: z.number().min(0), at: z.number().min(0).describe('a moment outside from and to') }),
  z.strictObject({ op: z.literal('freeze_frame'), id: ref.describe('a video layer'), at: z.number().describe('timeline seconds'), duration: z.number().min(0.05).max(600).default(1), newId: ref.optional() }),
  z.strictObject({ op: z.literal('roll_cut'), id: ref.describe('the clip before the cut'), by: z.number().describe('seconds later, or earlier when below 0') }),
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
  return { version: FORMAT, id, settings: settingsSchema.parse({ name }), layers: [], camera: [], audio: [], tracks: [], markers: [], assets: [] }
}

type Saved = Record<string, unknown> & { version?: unknown; settings?: Record<string, unknown> }
/** What each format needs to become the next one. A project made long ago goes through all of them in turn. */
const STEPS: Record<number, (p: Saved) => Saved> = {
  // Before this, a project was always as large as its own coordinates.
  1: p => { const s = p.settings ?? {}, w = Number(s.width ?? 1920), h = Number(s.height ?? 1080); return { ...p, settings: { ...s, quality: Math.min(w, h, 4320) } } },
  // Before this, the rows of the timeline were worked out each time. The ones it would have shown become its tracks.
  2: p => {
    type Clip = { id: string; start: number; duration: number }
    const layers = (p.layers ?? []) as Clip[], audio = (p.audio ?? []) as Clip[], rows = stack(layers, true), lanes = stack([...audio].sort((a, b) => a.start - b.start), false)
    const make = (kind: 'video' | 'audio', of: Map<string, number>) => Array.from({ length: Math.max(-1, ...of.values()) + 1 }, (_, i) => ({ id: `${kind === 'audio' ? 'a' : 'v'}-${i + 1}`, kind, name: '', auto: true, muted: false, hidden: false, locked: false }))
    return { ...p, tracks: [...make('video', rows), ...make('audio', lanes)], audio: audio.map(c => ({ ...c, track: `a-${lanes.get(c.id)! + 1}`, link: '' })),
      layers: layers.map(l => ({ ...l, track: `v-${rows.get(l.id)! + 1}` })).sort((a, b) => rows.get(a.id)! - rows.get(b.id)!) }
  },
  // Caption layers are new. Nothing else changes.
  4: p => p,
  // Exports used to keep the loudness of the mix. A video made then goes on sounding the same.
  5: p => ({ ...p, settings: { ...p.settings, loudness: 0 } }),
  // Before this, music had no way to know which sounds are speech. Sound separated from a video always was what someone filmed.
  3: p => ({ ...p, audio: ((p.audio ?? []) as { link?: string }[]).map(c => ({ ...c, voice: !!c.link, duck: 0 })) }),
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
  const used = new Set([...p.tracks, ...p.layers, ...p.camera, ...p.audio, ...p.markers].map(x => x.id))
  let n = 1
  while (used.has(`${stem}-${n}`)) n++
  return `${stem}-${n}`
}
function claimId(p: Project, wanted: unknown, stem: string): string {
  if (wanted === undefined || wanted === '') return freeId(p, stem)
  if ([...p.layers, ...p.camera, ...p.audio, ...p.markers, ...p.tracks].some(x => x.id === wanted)) throw new EditError(`the id "${wanted}" is already used`)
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
  const table = l.grade?.lut
  if (table && !p.assets.some(a => a.id === table && a.kind === 'lut')) throw new EditError(`there is no color table "${table}". Import a .cube file first`)
  if (l.pin && !p.layers.some(x => x.id === l.pin!.id && x.type === 'video')) throw new EditError(`there is no video layer "${l.pin.id}" to follow`)
  if (l.type === 'character') { for (const w of Object.values(l.cast.wear)) if (w) need(w.assetId); if (l.voice && !p.audio.some(a => a.id === l.voice!.clip)) throw new EditError(`there is no audio clip "${l.voice.clip}"`) }
  if (l.type === 'stage') for (const i of l.items) {
    if (i.kind === 'model') { if (!p.assets.some(a => a.id === i.assetId && a.kind === 'model')) throw new EditError(`there is no 3D model "${i.assetId}". Import a .glb file first`) } else need(i.assetId)
    if (i.kind === 'layer') { const on = p.layers.find(x => x.id === i.layer); if (!on || on.id === l.id || ['stage', 'cursor', 'adjust'].includes(on.type)) throw new EditError(`"${i.layer}" is not a layer that can be shown in a 3D scene; add that layer first`) }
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
  const inside = p.layers.filter(l => l.grade?.lut === id || l.type === 'browser' && l.blocks.some(b => b.assetId === id) || l.type === 'stage' && l.items.some(i => i.assetId === id) || l.type === 'character' && Object.values(l.cast.wear).some(w => w?.assetId === id)).length + (p.settings.background.assetId === id ? 1 : 0) + (p.settings.look?.lut === id ? 1 : 0)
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

/** Checks a track someone asked for by name. */
function onTrack(p: Project, id: unknown, kind: 'video' | 'audio') {
  if (!id) return
  const t = p.tracks.find(t => t.id === id)
  if (!t || t.kind !== kind) throw new EditError(`there is no ${kind === 'video' ? 'picture' : 'sound'} track "${id}". Existing: ${p.tracks.filter(t => t.kind === kind).map(t => t.id).join(', ') || 'none'}`)
  if (t.locked) throw new EditError(`track "${t.name || t.id}" is locked`)
}
function unlocked(p: Project, clip: { id: string; track: string }) {
  const t = p.tracks.find(t => t.id === clip.track)
  if (t?.locked) throw new EditError(`"${clip.id}" is on a locked track. Unlock "${t.name || t.id}" first`)
}
/** Puts a layer among those of a track, over what is already there when it came from below and under it when it came from above. */
function toTrack(p: Project, l: Layer, from: number): Layer[] {
  const order = p.tracks.filter(t => t.kind === 'video').map(t => t.id), to = order.indexOf(l.track), rest = p.layers.filter(x => x.id !== l.id), rank = (x: Layer) => order.indexOf(x.track)
  const at = from > to && from >= 0 ? rest.findIndex(x => rank(x) >= to) : rest.findIndex(x => rank(x) > to), i = at < 0 ? rest.length : at
  return [...rest.slice(0, i), l, ...rest.slice(i)]
}
/** Separated sound stays in step with its video. Whatever would begin before the video does is trimmed off. */
const follow = (c: AudioClip, by: number): AudioClip => {
  const start = round(c.start + by), over = Math.max(0, -start)
  return { ...c, start: Math.max(0, start), offset: round(c.offset + over), duration: Math.max(0.05, round(c.duration - over)) }
}
/** A change that only says where something starts moves it. One that also changes its length trims it. */
const moves = (patch: Record<string, unknown>) => 'start' in patch && !('duration' in patch) && !('trim' in patch) && !('offset' in patch)

function withTracks(p: Project, kind: 'video' | 'audio', list: Project['tracks']): Project {
  const other = p.tracks.filter(t => t.kind !== kind)
  return { ...p, tracks: kind === 'video' ? [...list, ...other] : [...other, ...list] }
}
function cutAudio(p: Project, id: string, at: number, newId: string): Project {
  const i = find(p.audio, id, 'audio clip'), c = p.audio[i], cut = round(at - c.start)
  if (cut < 0.05 || cut > c.duration - 0.05) throw new EditError(`${at}s is not inside audio clip "${id}"`)
  return { ...p, audio: replace(p.audio, i, { ...c, duration: cut, fadeOut: 0 },
    parse(audioSchema, { ...c, id: newId, start: round(at), offset: round(c.offset + cut), duration: round(c.duration - cut), fadeIn: 0 }, 'second half')) }
}

/** Settings that are a group of their own keep what a patch doesn't mention. */
function merged(old: Record<string, unknown>, patch: Record<string, unknown>, keys: readonly string[]) {
  const out = { ...patch }, plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
  for (const k of keys) if (plain(out[k]) && plain(old[k])) out[k] = { ...old[k] as object, ...out[k] as object, ...(k === 'cast' && plain(patch[k]) && plain((patch[k] as Record<string, unknown>).wear) ? { wear: Object.fromEntries(Object.entries({ ...(old[k] as { wear: object }).wear, ...(patch[k] as { wear: object }).wear }).filter(([, v]) => v)) } : {}) }
  return out
}
const speedy = (l: Layer) => l.type === 'video' && (l.speed !== 1 || !!l.ramp.length || l.freeze !== null)
/** Footage and sound are cut in two. Drawn things only get shorter, because their two halves would look the same. */
const footage = (l: Layer) => l.type === 'video' || l.type === 'cursor' && !!l.over
/** Music under speech plays on without a jump when something is cut out above it. */
const bed = (c: AudioClip) => c.duck > 0
/** Cuts all footage and sound at a moment. */
function slice(p: Project, at: number): Project {
  let q = p
  for (const l of p.layers) if (footage(l) && l.start < at - 0.05 && endOf(p, l) > at + 0.05 && l.start + l.duration > at + 0.05) q = applyOne(q, { op: 'split_layer', id: l.id, at })
  for (const c of q.audio) if (!bed(c) && c.start < at - 0.05 && c.start + c.duration > at + 0.05) q = cutAudio(q, c.id, at, freeId(q, 'audio'))
  return q
}
type Timed = { at: number }
/** The times kept inside a layer, put through a change. */
function retimed(l: Layer, shift: number, move: (t: number) => number | null): Layer {
  const go = <T extends Timed>(list: T[]) => list.flatMap(x => { const t = move(x.at + shift); return t === null ? [] : [{ ...x, at: round(Math.max(0, t - shift)) }] }).sort((a, b) => a.at - b.at)
  const out = { ...l, animations: go(l.animations), effects: go(l.effects) } as Layer
  if (out.type === 'cursor' && !out.over) out.moves = go(out.moves)
  if (out.type === 'stage') out.moves = go(out.moves)
  if (out.type === 'character') out.poses = go(out.poses)
  if (out.type === 'captions') out.words = out.words.flatMap(w => { const mid = (w.start + w.end) / 2 + shift, t = move(mid); return t === null ? [] : [{ ...w, start: round(Math.max(0, w.start + t - mid)), end: round(Math.max(0, w.end + t - mid)) }] }).sort((a, b) => a.start - b.start)
  return out
}
/** Whatever followed a piece that is gone follows another piece of the same file. */
function mended(p: Project, was: Project): Project {
  const file = (id: string, list: { id: string; assetId?: string }[]) => list.find(x => x.id === id)?.assetId, layers = p.layers.map(l => {
    let out = l
    if (l.pin && !p.layers.some(x => x.id === l.pin!.id)) { const a = file(l.pin.id, was.layers as { id: string; assetId?: string }[]), next = p.layers.find(x => x.type === 'video' && x.assetId === a); out = { ...out, pin: next ? { ...l.pin, id: next.id } : null } }
    if (out.type === 'character' && out.voice && !p.audio.some(c => c.id === (out as LayerOf<'character'>).voice!.clip)) { const a = file(out.voice.clip, was.audio), next = p.audio.find(c => c.assetId === a); out = { ...out, voice: next ? { ...out.voice, clip: next.id } : null } }
    if (out.type === 'stage' && out.items.some(i => i.kind === 'layer' && !p.layers.some(x => x.id === i.layer))) out = { ...out, items: out.items.filter(i => i.kind !== 'layer' || p.layers.some(x => x.id === i.layer)) }
    return out
  })
  return layers.every((l, i) => l === p.layers[i]) ? p : { ...p, layers }
}

function applyOne(p: Project, e: Edit): Project {
  switch (e.op) {
    case 'set_project': {
      const patch = { ...e.patch } as Record<string, unknown>
      Object.assign(patch, merged(p.settings, patch, ['background', 'desktop', 'look']))
      // Asking for a canvas of 3840 x 2160 has to give a 4K video, while turning a 4K project on its side has to keep it one.
      const short = (s: Record<string, unknown>) => Math.min(Number(s.width), Number(s.height)), next = { ...p.settings, ...patch }
      if (patch.quality === undefined && short(next) !== short(p.settings)) patch.quality = Math.min(4320, short(next))
      const settings = parse(settingsSchema, { ...p.settings, ...patch }, 'project settings')
      const bg = settings.background.assetId
      if (bg && !p.assets.some(a => a.id === bg && a.kind === 'image')) throw new EditError(`there is no image asset "${bg}"`)
      const table = settings.look?.lut
      if (table && !p.assets.some(a => a.id === table && a.kind === 'lut')) throw new EditError(`there is no color table "${table}". Import a .cube file first`)
      return { ...p, settings }
    }
    case 'add_layer': {
      const type = String(e.layer.type)
      if (!(LAYER_TYPES as readonly string[]).includes(type)) throw new EditError(`layer type must be one of ${LAYER_TYPES.join(', ')}`)
      const layer = parse(layerSchema, {
        x: p.settings.width / 2, y: p.settings.height / 2, ...e.layer, id: claimId(p, e.layer.id, type),
      }, `new ${type} layer`)
      checkAssets(p, layer); onTrack(p, layer.track, 'video')
      if (layer.track && e.index === undefined) return { ...p, layers: toTrack(p, layer, -1) }
      layer.track = ''
      const at = Math.min(e.index ?? p.layers.length, p.layers.length)
      return { ...p, layers: [...p.layers.slice(0, at), layer, ...p.layers.slice(at)] }
    }
    case 'update_layer': {
      const i = find(p.layers, e.id, 'layer'), old = p.layers[i]
      unlocked(p, old)
      if (('id' in e.patch && e.patch.id !== old.id) || ('type' in e.patch && e.patch.type !== old.type)) throw new EditError('a layer\'s id and type cannot change')
      const layer = parse(layerSchema, { ...old, ...merged(old, e.patch, ['enter', 'exit', 'grade', 'crop', 'key', 'cast']) }, `layer "${e.id}"`)
      checkAssets(p, layer)
      if (speedy(layer) && !(layer.type === 'video' && layer.freeze !== null) && p.audio.some(c => c.link === e.id)) throw new EditError('its sound is separate, so its speed has to stay 1. Use attach_audio first')
      const by = moves(e.patch) ? layer.start - old.start : 0, audio = by ? p.audio.map(c => c.link === e.id ? follow(c, by) : c) : p.audio
      if (layer.track === old.track) return { ...p, audio, layers: replace(p.layers, i, layer) }
      onTrack(p, layer.track, 'video')
      return { ...p, audio, layers: layer.track ? toTrack(p, layer, p.tracks.findIndex(t => t.id === old.track)) : replace(p.layers, i, layer) }
    }
    case 'remove_layer': {
      const layers = replace(p.layers, find(p.layers, e.id, 'layer'))
      const old = p.layers.find(l => l.id === e.id)!
      unlocked(p, old)
      return mended({ ...p, audio: p.audio.some(c => c.link === e.id) ? p.audio.map(c => c.link === e.id ? { ...c, link: '' } : c) : p.audio, layers: layers.map(l => {
        if (l.type !== 'cursor') return l
        const next = l.moves.some(m => m.target === e.id) ? { ...l, moves: l.moves.filter(m => m.target !== e.id) } : l
        return next.over?.id === e.id ? leave(next, old, layers) : next
      }) }, p)
    }
    case 'duplicate_layer': {
      const i = find(p.layers, e.id, 'layer'), old = p.layers[i]
      const copy = { ...structuredClone(old), id: claimId(p, e.newId, old.type), start: e.start ?? old.start, track: '' }
      let q: Project = p
      for (const c of p.audio.filter(c => c.link === old.id)) q = { ...q, audio: [...q.audio, follow({ ...c, id: freeId(q, 'audio'), link: copy.id, track: '' }, copy.start - old.start)] }
      return { ...q, layers: [...p.layers.slice(0, i + 1), parse(layerSchema, copy, 'copy'), ...p.layers.slice(i + 1)] }
    }
    case 'split_layer': {
      const i = find(p.layers, e.id, 'layer'), l = p.layers[i], cut = round(e.at - l.start)
      unlocked(p, l)
      if (cut < 0.05 || cut > l.duration - 0.05) throw new EditError(`${e.at}s is not inside layer "${e.id}" (${l.start}s to ${round(l.start + l.duration)}s)`)
      if (endOf(p, l) <= e.at) throw new EditError(`the mouse has already closed layer "${e.id}" by ${e.at}s`)
      // The second half begins where the mouse had carried the window, and takes over the jobs still to come.
      const gone = draggedBy(p, l.id, e.at), id = claimId(p, e.newId, l.type), by = { x: gone.x, y: gone.y } as Record<string, number>
      const a = { ...l, duration: cut, exit: { ...l.exit, preset: 'none' as const } }
      const b = { ...structuredClone(l), id, start: round(e.at), trim: round(l.trim + cut), duration: round(l.duration - cut), enter: { ...l.enter, preset: 'none' as const },
        x: round(l.x + gone.x), y: round(l.y + gone.y), animations: l.animations.map(m => by[m.prop] ? { ...m, to: round(m.to + by[m.prop]) } : m) }
      const layers = replace<Layer>(p.layers, i, a, parse(layerSchema, b, 'second half'))
      // Separated sound is cut at the same place, and each half stays with its own picture.
      let q: Project = { ...p, layers: [...layers] }
      for (const c of p.audio.filter(c => c.link === l.id)) {
        if (c.start < e.at - 0.05 && c.start + c.duration > e.at + 0.05) { const half = freeId(q, 'audio'); q = cutAudio(q, c.id, e.at, half); q = { ...q, audio: q.audio.map(x => x.id === half ? { ...x, link: id } : x) } }
        else if (c.start >= e.at - 0.05) q = { ...q, audio: q.audio.map(x => x.id === c.id ? { ...x, link: id } : x) }
      }
      return { ...q, layers: layers.map(c => c.type !== 'cursor' || !c.moves.some(m => m.target === l.id) ? c : { ...c, moves: c.moves.map(m => {
        const at = c.start - c.trim + m.at
        return m.target === l.id && (m.action === 'drag' ? at : at + m.duration) >= e.at ? { ...m, target: id } : m
      }) }) }
    }
    case 'reorder_layer': {
      const i = find(p.layers, e.id, 'layer'), rest = replace(p.layers, i)
      unlocked(p, p.layers[i])
      const at = Math.min(e.index, rest.length)
      return { ...p, layers: [...rest.slice(0, at), { ...p.layers[i], track: '' }, ...rest.slice(at)] }
    }
    case 'caption_text': {
      const i = find(p.layers, e.id, 'layer'), l = p.layers[i]
      unlocked(p, l)
      if (l.type !== 'captions') throw new EditError(`layer "${e.id}" has no captions`)
      const t = e.at - l.start + l.trim, g = groups(l.words, l.perCaption).findLast(g => g[0].start <= t + 0.002)
      if (!g || t > g.at(-1)!.end + 0.5) throw new EditError(`no caption is showing at ${e.at}s`)
      const at = l.words.indexOf(g[0])
      return { ...p, layers: replace(p.layers, i, parse(layerSchema, { ...l, words: [...l.words.slice(0, at), ...reword(g, e.text), ...l.words.slice(at + g.length)] }, 'captions')) }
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
      const asset = p.assets.find(a => a.id === e.clip.assetId && (a.kind === 'audio' || a.hasAudio))
      if (!asset) throw new EditError(`there is no audio asset "${e.clip.assetId}"`)
      const offset = Number(e.clip.offset ?? 0)
      const clip = parse(audioSchema, { name: asset.name, duration: Math.max(0.05, (asset.duration ?? 5) - offset), ...e.clip, id: claimId(p, e.clip.id, 'audio') }, 'audio clip')
      onTrack(p, clip.track, 'audio')
      if (clip.link && !p.layers.some(l => l.id === clip.link && l.type === 'video')) throw new EditError(`there is no video layer "${clip.link}" to link to`)
      return { ...p, audio: [...p.audio, clip] }
    }
    case 'update_audio': {
      const i = find(p.audio, e.id, 'audio clip'), old = p.audio[i]
      unlocked(p, old)
      const clip = parse(audioSchema, { ...p.audio[i], ...e.patch, id: e.id }, `audio clip "${e.id}"`)
      if (!p.assets.some(a => a.id === clip.assetId && (a.kind === 'audio' || a.hasAudio))) throw new EditError(`there is no audio asset "${clip.assetId}"`)
      if (clip.track !== old.track) onTrack(p, clip.track, 'audio')
      const video = p.layers.find(l => l.id === clip.link)
      if (clip.link && video?.type !== 'video') throw new EditError(`there is no video layer "${clip.link}" to link to`)
      if (video && old.link && moves(e.patch) && clip.start !== old.start) {
        // Moving the sound moves its picture, and any other sound of the same video.
        const by = Math.max(clip.start - old.start, -video.start)
        unlocked(p, video)
        return { ...p, layers: p.layers.map(l => l.id === video.id ? { ...l, start: round(l.start + by) } : l), audio: p.audio.map((c, j) => j === i ? { ...clip, start: round(old.start + by) } : c.link === video.id ? follow(c, by) : c) }
      }
      return { ...p, audio: replace(p.audio, i, clip) }
    }
    case 'remove_audio': { const i = find(p.audio, e.id, 'audio clip'); unlocked(p, p.audio[i]); return mended({ ...p, audio: replace(p.audio, i) }, p) }
    case 'detach_audio': {
      const i = find(p.layers, e.id, 'layer'), l = p.layers[i], a = l.type === 'video' ? p.assets.find(a => a.id === l.assetId) : undefined
      unlocked(p, l)
      if (l.type !== 'video' || !a?.hasAudio) throw new EditError(`layer "${e.id}" has no sound`)
      if (p.audio.some(c => c.link === l.id)) throw new EditError(`the sound of "${e.id}" is already separate`)
      if (speedy(l)) throw new EditError('only a video at normal speed can have its sound separated. Set its speed to 1 first')
      const long = Math.min(endOf(p, l) - l.start, (a.duration ?? 7200) - l.trim)
      if (long < 0.05) throw new EditError(`layer "${e.id}" has run out of sound`)
      const clip = parse(audioSchema, { id: claimId(p, e.newId, 'audio'), name: l.name || a.name, assetId: a.id, start: l.start, offset: l.trim, duration: round(long), volume: l.volume || 1, link: l.id, voice: true }, 'sound')
      return { ...p, layers: replace<Layer>(p.layers, i, { ...l, volume: 0 }), audio: [...p.audio, clip] }
    }
    case 'attach_audio': {
      const i = find(p.layers, e.id, 'layer'), l = p.layers[i], mine = p.audio.filter(c => c.link === l.id)
      unlocked(p, l)
      if (l.type !== 'video' || !mine.length) throw new EditError(`layer "${e.id}" has no separate sound`)
      mine.forEach(c => unlocked(p, c))
      return { ...p, layers: replace<Layer>(p.layers, i, { ...l, volume: mine[0].volume }), audio: p.audio.filter(c => c.link !== l.id) }
    }
    case 'add_track': {
      const t = parse(trackSchema, { auto: false, ...e.track, id: claimId(p, e.track.id, e.track.kind === 'audio' ? 'a' : 'v') }, 'track'), mine = p.tracks.filter(x => x.kind === t.kind), at = Math.min(e.index ?? mine.length, mine.length)
      return withTracks(p, t.kind, [...mine.slice(0, at), t, ...mine.slice(at)])
    }
    case 'update_track': {
      const i = find(p.tracks, e.id, 'track'), old = p.tracks[i], t = parse(trackSchema, { ...old, ...e.patch, id: old.id, kind: old.kind }, `track "${e.id}"`)
      // One that has been named is meant to stay.
      return { ...p, tracks: replace(p.tracks, i, t.name && t.name !== old.name ? { ...t, auto: false } : t) }
    }
    case 'move_track': {
      const t = p.tracks[find(p.tracks, e.id, 'track')], rest = p.tracks.filter(x => x.kind === t.kind && x.id !== t.id), at = Math.min(e.index, rest.length)
      return withTracks(p, t.kind, [...rest.slice(0, at), t, ...rest.slice(at)])
    }
    case 'remove_track': {
      const t = p.tracks[find(p.tracks, e.id, 'track')]
      if (t.locked) throw new EditError(`track "${t.name || t.id}" is locked`)
      const q = p.layers.filter(l => l.track === t.id).reduce((q, l) => applyOne(q, { op: 'remove_layer', id: l.id }), p)
      return { ...q, audio: q.audio.filter(c => c.track !== t.id), tracks: q.tracks.filter(x => x.id !== t.id) }
    }
    case 'split_audio': { unlocked(p, p.audio[find(p.audio, e.id, 'audio clip')]); return cutAudio(p, e.id, e.at, claimId(p, e.newId, 'audio')) }
    case 'add_marker': return { ...p, markers: [...p.markers, parse(markerSchema, { ...e.marker, id: claimId(p, e.marker.id, 'marker') }, 'marker')].sort((a, b) => a.at - b.at) }
    case 'update_marker': {
      const i = find(p.markers, e.id, 'marker')
      return { ...p, markers: replace(p.markers, i, parse(markerSchema, { ...p.markers[i], ...e.patch, id: e.id }, 'marker')).sort((a, b) => a.at - b.at) }
    }
    case 'remove_marker': return { ...p, markers: replace(p.markers, find(p.markers, e.id, 'marker')) }
    case 'remove_asset': {
      if (!p.assets.some(a => a.id === e.id)) throw new EditError(`there is no asset "${e.id}"`)
      const uses = assetUses(p, e.id), left = uses.layers.reduce((q, l) => applyOne(q, { op: 'remove_layer', id: l.id }), p), bg = p.settings.background
      const look = p.settings.look, settings = bg.assetId === e.id || look?.lut === e.id ? { ...p.settings, background: bg.assetId === e.id ? { ...bg, assetId: '' } : bg, look: look?.lut === e.id ? { ...look, lut: '' } : look } : p.settings
      return mended({ ...left, assets: p.assets.filter(a => a.id !== e.id), audio: left.audio.filter(a => a.assetId !== e.id), settings,
        layers: left.layers.map(l => {
          if (l.grade?.lut === e.id) l = { ...l, grade: { ...l.grade, lut: '' } }
          if (l.type === 'browser' && l.blocks.some(b => b.assetId === e.id)) return { ...l, blocks: l.blocks.map(b => b.assetId === e.id ? { ...b, assetId: '' } : b) }
          if (l.type === 'stage' && l.items.some(i => i.assetId === e.id)) return { ...l, items: l.items.flatMap(i => i.assetId !== e.id ? [i] : i.kind === 'model' ? [] : [{ ...i, assetId: '' }]) }
          if (l.type === 'character' && Object.values(l.cast.wear).some(w => w?.assetId === e.id)) return { ...l, cast: { ...l.cast, wear: Object.fromEntries(Object.entries(l.cast.wear).filter(([, w]) => w?.assetId !== e.id)) } }
          return l
        }) }, p)
    }
    case 'cut_time': {
      const { from, to } = e, long = round(to - from)
      if (long < 0.02) throw new EditError('"to" has to be after "from"')
      if (long > p.settings.duration - 0.1) throw new EditError('that would leave nothing of the video')
      const keep = new Map(p.tracks.map(t => [t.id, t.locked]))
      let q = slice(slice({ ...p, tracks: p.tracks.map(t => t.locked ? { ...t, locked: false } : t) }, from), to)
      const inside = (x: { start: number; duration: number }) => x.start >= from - 0.051 && x.start + x.duration <= to + 0.051
      for (const l of q.layers) if (inside(l)) q = applyOne(q, { op: 'remove_layer', id: l.id })
      const move = (t: number) => t >= to ? t - long : t > from ? null : t, at = (t: number) => round(move(t) ?? from)
      const starts = new Map(q.layers.map(l => [l.id, l.start]))
      q = { ...q, settings: { ...q.settings, duration: round(q.settings.duration - long) },
        layers: q.layers.map(l => {
          const end = l.start + l.duration, over = Math.max(0, Math.min(end, to) - Math.max(l.start, from))
          if (over <= 0.051 || footage(l)) return { ...l, start: at(l.start) }
          const s = l.start - l.trim
          // Its beginning is gone: it starts where the cut is, with everything after the cut in place.
          if (l.start >= from) return { ...retimed(l, s, t => t - (to - l.start) >= s ? t - (to - l.start) : null), start: round(from), duration: round(Math.max(0.05, l.duration - over)) }
          return { ...retimed(l, s, move), duration: round(Math.max(0.05, l.duration - over)) }
        }),
        audio: q.audio.flatMap((c): AudioClip[] => {
          if (bed(c)) { const over = Math.max(0, Math.min(c.start + c.duration, to) - Math.max(c.start, from)); return c.duration - over < 0.05 ? [] : [{ ...c, start: at(c.start), duration: round(c.duration - over) }] }
          if (inside(c)) return []
          // Sound that ran on past its own picture stands by itself once the two are apart.
          const on = c.link ? starts.get(c.link) : undefined
          return [{ ...c, start: at(c.start), ...(on !== undefined && (on >= to - 0.051) !== (c.start >= to - 0.051) ? { link: '' } : {}) }]
        }),
        camera: q.camera.flatMap(c => { const t = move(c.at); return t === null ? [] : [{ ...c, at: round(t) }] }),
        markers: q.markers.map(m => ({ ...m, at: at(m.at) })),
        tracks: q.tracks.map(t => keep.get(t.id) ? { ...t, locked: true } : t) }
      return mended(q, p)
    }
    case 'move_time': {
      const { from, to, at } = e, long = round(to - from)
      if (long < 0.02) throw new EditError('"to" has to be after "from"')
      if (at > from && at < to) throw new EditError('"at" has to be outside the part that moves')
      const keep = new Map(p.tracks.map(t => [t.id, t.locked])), q = slice(slice(slice({ ...p, tracks: p.tracks.map(t => t.locked ? { ...t, locked: false } : t) }, from), to), at)
      const move = (t: number) => { const s = t + 0.0005; return at >= to ? s >= from && s < to ? t + at - to : s >= to && s < at ? t - long : t : s >= from && s < to ? t - (from - at) : s >= at && s < from ? t + long : t }
      const [lo, hi] = [Math.min(from, at), Math.max(to, at)], edges = [from, to, at]
      // Something that lies across an edge, such as a title over both parts, stays where it is.
      const whole = (x: { start: number; duration: number }) => x.start >= lo - 0.051 && x.start + x.duration <= hi + 0.051 && !edges.some(t => x.start < t - 0.051 && x.start + x.duration > t + 0.051)
      const near = (t: number) => edges.find(x => Math.abs(x - t) <= 0.051) ?? t
      return { ...q,
        layers: q.layers.map(l => whole(l) ? { ...l, start: round(Math.max(0, l.start + move(near(l.start)) - near(l.start))) } : footage(l) ? l : retimed(l, l.start - l.trim, move)),
        audio: q.audio.map(c => whole(c) && !bed(c) ? { ...c, start: round(Math.max(0, c.start + move(near(c.start)) - near(c.start))) } : c),
        camera: q.camera.map(c => ({ ...c, at: round(move(c.at)) })).sort((a, b) => a.at - b.at), markers: q.markers.map(m => ({ ...m, at: round(move(m.at)) })).sort((a, b) => a.at - b.at),
        tracks: q.tracks.map(t => keep.get(t.id) ? { ...t, locked: true } : t) }
    }
    case 'freeze_frame': {
      const l = p.layers[find(p.layers, e.id, 'layer')], id = claimId(p, e.newId, 'freeze'), long = e.duration
      unlocked(p, l)
      if (l.type !== 'video') throw new EditError(`layer "${e.id}" is not a video`)
      if (e.at < l.start - 0.01 || e.at > l.start + l.duration + 0.01) throw new EditError(`${e.at}s is not inside layer "${e.id}"`)
      const o = poseAt(p, { ...l, enter: { ...l.enter, preset: 'none' }, exit: { ...l.exit, preset: 'none' }, effects: [] }, e.at), file = p.assets.find(a => a.id === l.assetId)?.duration ?? 1e9
      let q = p
      if (e.at > l.start + 0.05 && e.at < l.start + l.duration - 0.05) q = applyOne(q, { op: 'split_layer', id: l.id, at: e.at })
      const at = e.at <= l.start + 0.05 ? l.start : e.at >= l.start + l.duration - 0.05 ? l.start + l.duration : e.at
      q = applyOne(q, { op: 'shift_time', from: round(at), by: long })
      const still = parse(layerSchema, { ...structuredClone(l), id, name: `${l.name || 'Video'}, frozen`.slice(0, 120), start: round(at), duration: long, trim: 0, volume: 0, ramp: [], freeze: Math.max(0, Math.min(file, fileAt(l, at - l.start + l.trim))), x: round(o.x), y: round(o.y), scale: o.scaleX, rotation: o.rotation, opacity: o.opacity, w: o.w, h: o.h, focusX: o.focusX, focusY: o.focusY, animations: [], effects: [], enter: { ...l.enter, preset: 'none' }, exit: { ...l.exit, preset: 'none' } }, 'frozen frame')
      const i = q.layers.findIndex(x => x.id === l.id); return { ...q, layers: [...q.layers.slice(0, i + 1), still, ...q.layers.slice(i + 1)] }
    }
    case 'roll_cut': {
      const sound = p.audio.some(c => c.id === e.id), list: (Layer | AudioClip)[] = sound ? p.audio : p.layers, a = list[find(list, e.id, 'clip')], end = a.start + a.duration
      const b = list.find(x => x.track === a.track && x.id !== a.id && Math.abs(x.start - end) < 0.06)
      unlocked(p, a)
      if (!b) throw new EditError(`no clip follows "${e.id}" directly on its track`)
      const skipped = 'trim' in b ? b.trim : b.offset, by = round(Math.max(-(a.duration - 0.05), footage(b as Layer) || sound ? -skipped : -Infinity, Math.min(b.duration - 0.05, e.by)))
      const change = <T extends Layer | AudioClip>(x: T): T => x.id === a.id ? { ...x, duration: round(a.duration + by) } : x.id === b.id ? { ...x, start: round(b.start + by), duration: round(b.duration - by), ...('trim' in b ? { trim: round(Math.max(0, b.trim + by)) } : { offset: round(Math.max(0, b.offset + by)) }) } : x
      return sound ? { ...p, audio: p.audio.map(change) } : { ...p, layers: p.layers.map(change) }
    }
    case 'shift_time': {
      const move = (t: number) => t >= e.from ? Math.max(0, round(t + e.by)) : t
      return {
        ...p,
        settings: parse(settingsSchema, { ...p.settings, duration: round(p.settings.duration + e.by) }, 'project length'),
        layers: p.layers.map(l => {
          if (l.type === 'captions' && l.start < e.from && l.start + l.duration > e.from) {
            // One layer holds the captions of the whole video. What was said in a part that is cut out goes with it.
            const shift = l.start - l.trim, cut = Math.min(e.from, e.from + e.by)
            return { ...l, duration: round(Math.max(0.05, l.duration + e.by)), words: l.words.flatMap(w => { const mid = (w.start + w.end) / 2 + shift; return mid >= e.from ? [{ ...w, start: round(Math.max(0, w.start + e.by)), end: round(Math.max(0, w.end + e.by)) }] : mid >= cut ? [] : [w] }) }
          }
          if (l.type !== 'cursor' || l.over || l.start >= e.from || l.start + l.duration <= e.from) return { ...l, start: move(l.start) }
          // One mouse usually works through the whole video, so its later jobs stay with the windows they are for.
          const shift = l.start - l.trim, later = (a: number) => round(Math.max(0, move(a + shift) - shift)), timed = <T extends { at: number }>(list: T[]) => list.map(x => ({ ...x, at: later(x.at) }))
          return { ...l, duration: round(Math.max(0.05, l.duration + e.by)), moves: timed(l.moves).sort((a, b) => a.at - b.at), animations: timed(l.animations), effects: timed(l.effects) }
        }),
        // Separated sound goes with its video, even when it begins a little before it.
        audio: p.audio.map(c => { const l = c.link && p.layers.find(l => l.id === c.link); return l ? follow(c, move(l.start) - l.start) : { ...c, start: move(c.start) } }),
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
  // Only once everything is in place, so clips moved together never push each other off their track on the way.
  return settle(p, project)
}
