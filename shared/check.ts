/** What to look at before exporting. Everything here can be told from the project alone, and quickly. */
import { endOf, isLive } from './motion.ts'
import { trackOf, silent } from './tracks.ts'
import type { Project } from './schema.ts'

export type Finding = { level: 'stop' | 'look'; text: string; id?: string; at?: number }
/** The part of the picture that apps and televisions don't cover, as shares of each side. Tall videos lose the most, to buttons and descriptions. */
export const safeZone = (W: number, H: number) => H > W * 1.2 ? { left: 0.05, top: 0.1, right: 0.14, bottom: 0.2 } : W > H * 1.2 ? { left: 0.05, top: 0.05, right: 0.05, bottom: 0.05 } : { left: 0.05, top: 0.06, right: 0.05, bottom: 0.08 }

export function inspect(p: Project, from = 0, to = p.settings.duration): Finding[] {
  const out: Finding[] = [], name = (x: { id: string; name: string }) => x.name || x.id, seen = p.layers.filter(l => !l.hidden && !trackOf(p, l)?.hidden && l.start < to && l.start + l.duration > from)
  const has = (id: string) => p.assets.some(a => a.id === id)
  for (const l of seen) {
    if ((l.type === 'video' || l.type === 'image') && !has(l.assetId)) out.push({ level: 'look', id: l.id, at: l.start, text: `${name(l)} has no file, so it shows a gray box.` })
    if (l.type === 'video' && l.freeze === null && !l.ramp.length) { const long = p.assets.find(a => a.id === l.assetId)?.duration; if (long && (l.trim + l.duration) * l.speed > long + 0.25) out.push({ level: 'look', id: l.id, at: Math.round((l.start + long / l.speed - l.trim) * 100) / 100, text: `${name(l)} is longer than its video, so it stops on the last frame.` }) }
    if (l.type === 'captions' && !l.words.length) out.push({ level: 'look', id: l.id, text: `${name(l)} has no words yet. Press Listen again.` })
    if (l.type === 'stage' && !l.items.length) out.push({ level: 'look', id: l.id, at: l.start, text: `${name(l)} is an empty 3D scene.` })
    if (l.type === 'character' && l.voice && !p.audio.some(a => a.id === l.voice!.clip)) out.push({ level: 'look', id: l.id, at: l.start, text: `${name(l)} was speaking a recording that is no longer there.` })
  }
  const last = Math.max(0, ...seen.map(l => Math.min(to, endOf(p, l))), ...p.audio.filter(c => !silent(p, c)).map(c => Math.min(to, c.start + c.duration)))
  if (!seen.length && !p.audio.some(c => !silent(p, c))) out.push({ level: 'look', text: 'There is nothing in this part of the video.' })
  else if (to - last > 1) out.push({ level: 'look', at: last, text: `Nothing happens in the last ${(to - last).toFixed(1)} seconds.` })
  for (const c of p.audio) if (!silent(p, c) && (c.volume > 2 || Math.max(c.low, c.mid, c.high) > 12) && c.start < to && c.start + c.duration > from) out.push({ level: 'look', id: c.id, at: c.start, text: `${name(c)} is turned up so far that it may distort.` })
  if (p.settings.loudness && p.settings.loudness > -9) out.push({ level: 'look', text: `The loudness is set to ${p.settings.loudness} LUFS, which will sound crushed. -14 suits most places.` })
  return out
}
/** Moments worth looking at for text that runs into the edges. */
export function textMoments(p: Project, from: number, to: number) {
  const list = p.layers.filter(l => (l.type === 'text' || l.type === 'captions') && !l.hidden).flatMap(l => l.type === 'captions' ? l.words.filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 5)) === 0).map(w => w.start + 0.05 + l.start - l.trim) : [l.start + l.duration * 0.6]).filter(t => t >= from && t < to && p.layers.some(l => isLive(p, l, t)))
  return [...new Set(list.map(t => Math.round(t * 20) / 20))].slice(0, 24)
}
