/**
 * Keeps every clip on a track, with no two clips on one track at the same time. Picture tracks are listed from the
 * bottom of the picture to the top, and layers stay sorted by them, so the order of the layers is always what is
 * drawn over what.
 */
import type { AudioClip, Layer, Project, Track } from './schema.ts'

type Span = { start: number; duration: number }
export const meets = (a: Span, b: Span) => a.start < b.start + b.duration - 0.001 && a.start + a.duration > b.start + 0.001

const known = new WeakMap<Track[], Map<string, Track>>()
export function trackOf(p: Project, clip: { track: string }): Track | undefined {
  let m = known.get(p.tracks)
  if (!m) known.set(p.tracks, m = new Map(p.tracks.map(t => [t.id, t])))
  return m.get(clip.track)
}
/** Whether a clip makes no sound because of its track. */
export const silent = (p: Project, c: { track: string }) => { const t = trackOf(p, c); return !!t && (t.muted || t.hidden) }

function freeTrack(tracks: Track[], kind: Track['kind']): Track {
  const stem = kind === 'audio' ? 'a' : 'v'
  let n = 1
  while (tracks.some(t => t.id === `${stem}-${n}`)) n++
  return { id: `${stem}-${n}`, kind, name: '', auto: true, muted: false, hidden: false, locked: false }
}
const open = (t: Track) => !t.locked && !t.hidden

/** Finds a layer a track above everything it covers and below everything that covers it, as close as possible to the one it wants. */
function placeLayer(layers: Layer[], tracks: Track[], i: number, want: number): [Layer[], Track[]] {
  const l = layers[i], at = (x: Layer) => tracks.findIndex(t => t.id === x.track)
  let lo = -1, hi = tracks.length
  layers.forEach((x, j) => { if (j === i || !meets(x, l)) return; const k = at(x); if (k < 0) return; if (j < i) lo = Math.max(lo, k); else hi = Math.min(hi, k) })
  const goal = want < 0 ? lo + 1 : want
  const free = tracks.map((t, k) => k).filter(k => k > lo && k < hi && open(tracks[k])).sort((a, b) => Math.abs(a - goal) - Math.abs(b - goal))
  if (free.length) return [layers.map((x, j) => j === i ? { ...x, track: tracks[free[0]].id } : x), tracks]
  const made = freeTrack(tracks, 'video'), slot = Math.max(lo + 1, Math.min(hi, goal))
  return [layers.map((x, j) => j === i ? { ...x, track: made.id } : x), [...tracks.slice(0, slot), made, ...tracks.slice(slot)]]
}

/** Puts the clips an edit touched on tracks they fit on, and drops automatic tracks that have become empty. */
export function settle(p: Project, was: Project): Project {
  if (p.layers === was.layers && p.audio === was.audio && p.tracks === was.tracks) return p
  let pictures = p.tracks.filter(t => t.kind === 'video'), sounds = p.tracks.filter(t => t.kind === 'audio'), layers = p.layers, audio = p.audio
  const before = new Map<string, Layer | AudioClip>([...was.layers, ...was.audio].map(x => [x.id, x]))
  for (const { id } of p.layers.filter(l => before.get(l.id) !== l)) {
    const i = layers.findIndex(l => l.id === id), l = layers[i], on = pictures.findIndex(t => t.id === l.track)
    if (on >= 0 && !layers.some((x, j) => j !== i && x.track === l.track && meets(x, l))) continue
    const old = pictures.findIndex(t => t.id === (l.track || (before.get(id) as Layer | undefined)?.track))
    ;[layers, pictures] = placeLayer(layers, pictures, i, old)
  }
  for (const { id } of p.audio.filter(c => before.get(c.id) !== c)) {
    const c = audio.find(x => x.id === id)!, on = sounds.findIndex(t => t.id === c.track), clear = (t: Track) => !audio.some(x => x !== c && x.track === t.id && meets(x, c))
    if (on >= 0 && clear(sounds[on])) continue
    const from = Math.max(0, on), free = sounds.filter(t => open(t) && clear(t)).sort((a, b) => Math.abs(sounds.indexOf(a) - from) - Math.abs(sounds.indexOf(b) - from))[0]
    const to = free ?? freeTrack(sounds, 'audio')
    if (!free) sounds = [...sounds, to]
    audio = audio.map(x => x === c ? { ...x, track: to.id } : x)
  }
  const used = new Set([...layers, ...audio].map(x => x.track)), keep = (t: Track) => !t.auto || used.has(t.id)
  pictures = pictures.filter(keep); sounds = sounds.filter(keep)
  const order = new Map(pictures.map((t, i) => [t.id, i]))
  layers = layers.map((l, i) => ({ l, i })).sort((a, b) => order.get(a.l.track)! - order.get(b.l.track)! || a.i - b.i).map(x => x.l)
  const same = p.tracks.length === pictures.length + sounds.length && [...pictures, ...sounds].every((t, i) => t === p.tracks[i])
  return { ...p, layers, audio, tracks: same ? p.tracks : [...pictures, ...sounds] }
}
