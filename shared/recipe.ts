/** Works out exactly how a video was made, as instructions someone else could follow. Everything here is measured from the project, never guessed. */
import { groups, type Word } from './words.ts'
import type { Layer, LayerOf, Project } from './schema.ts'
import { resolve } from './style.ts'

/** What a style's rules have to explain, so the video it came from can be made again. */
export const PARTS = ['In short', 'Hook', 'Structure', 'Pacing', 'Composition', 'Text and captions', 'Camera and motion', 'Color and light', 'Sound', 'Recreate it step by step', 'Never'] as const
/** The parts a set of rules leaves out, or only names without saying anything. */
export function missing(rules: string): string[] {
  const parts = new Map<string, string>(); let at = ''
  for (const line of rules.split('\n')) { const h = /^#{1,4}\s+(.+?)\s*:?\s*$/.exec(line); if (h) parts.set(at = h[1].toLowerCase(), ''); else parts.set(at, (parts.get(at) ?? '') + line.trim()) }
  return PARTS.filter(p => (parts.get(p.toLowerCase()) ?? '').length < (p === 'Never' ? 20 : 60))
}

const r1 = (n: number) => Math.round(n * 10) / 10, r2 = (n: number) => Math.round(n * 100) / 100, pct = (n: number) => `${Math.round(n * 100)}%`
const mid = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0 }
/** "pop 6, fade 2", the most common first. */
const tally = (list: string[]) => { const n = new Map<string, number>(); for (const x of list) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1]).map(([k, c]) => c > 1 ? `${k} (${c} times)` : k).join(', ') }
const quote = (s: string, n = 60) => { const t = s.replace(/\s+/g, ' ').trim(); return JSON.stringify(t.length > n ? `${t.slice(0, n - 1)}…` : t) }
const some = <T>(list: T[], most: number, line: (x: T) => string) => [...list.slice(0, most).map(line), ...(list.length > most ? [`- …and ${list.length - most} more in the same way`] : [])]

/** Where something sits, in words and as parts of the picture, so it carries over to any size. */
function place(l: Layer, W: number, H: number) {
  if (l.type === 'cursor') return ''
  const x = l.x / W, y = l.y / H, col = x < 0.36 ? 'left' : x > 0.64 ? 'right' : '', row = y < 0.36 ? 'top' : y > 0.64 ? 'bottom' : ''
  const size = 'w' in l && 'h' in l ? `, ${pct(l.w * l.scale / W)} of the width and ${pct(l.h * l.scale / H)} of the height` : ''
  return `${[row, col].filter(Boolean).join(' ') || 'middle'} (${pct(x)} across, ${pct(y)} down)${size}`
}
function called(l: Layer): string {
  if (l.type === 'text') return `text ${quote(l.text)}`
  if (l.type === 'character') return `character ${quote(l.name || l.cast.name)}`
  if (l.type === 'cursor') return 'mouse'
  return `${l.type === 'stage' ? '3D scene' : l.type === 'adjust' ? 'adjustment' : l.type}${l.name ? ` ${quote(l.name, 40)}` : ''}`
}
/** What a layer does while it is on screen. */
function acts(l: Layer): string {
  const out: string[] = [], turns = new Map<string, number>()
  if (l.enter.preset !== 'none') out.push(`comes in with ${l.enter.preset} over ${r2(l.enter.duration)} s`)
  for (const a of l.animations) turns.set(a.prop, (turns.get(a.prop) ?? 0) + 1)
  if (turns.size) out.push(`animates ${[...turns].map(([k, n]) => n > 1 ? `${k} ${n} times` : k).join(', ')}`)
  if (l.effects.length) out.push(`effects: ${tally(l.effects.map(e => e.preset))}`)
  if (l.type === 'cursor' && l.moves.length) out.push(`${l.moves.length} moves (${tally(l.moves.map(m => m.action))})`)
  if (l.type === 'video') { if (l.speed !== 1) out.push(`plays at ${l.speed} times speed`); if (l.ramp?.length) out.push('changes speed part-way'); if (l.freeze !== null) out.push('is a frozen frame') }
  if (l.type === 'character') { if (l.poses.length) out.push(`acts ${l.poses.length} times (${tally(l.poses.flatMap(q => [q.pose, q.face]).filter((x): x is NonNullable<typeof x> => !!x).map(String)) || 'looks and reaches'})`); if (l.voice) out.push('speaks, with its mouth moving') }
  if (l.type === 'stage') out.push(`shows ${l.items.length} ${l.items.length === 1 ? 'thing' : 'things'} in 3D${l.moves.length ? ` with ${l.moves.length} camera ${l.moves.length === 1 ? 'move' : 'moves'}` : ''}`)
  if (l.pin) out.push('follows something in a video')
  if (l.is3D) out.push(`is tilted in depth (${r1(l.rotateX)}°, ${r1(l.rotateY)}°)`)
  if (l.blend !== 'normal') out.push(`is mixed with ${l.blend}`)
  if (l.exit.preset !== 'none') out.push(`leaves with ${l.exit.preset} over ${r2(l.exit.duration)} s`)
  return out.join('; ')
}

type Beat = { at: number; what: string }
/** Every moment at which something new happens on screen, in order. Things that happen together count once. */
export function beatsOf(p: Project): Beat[] {
  const all: Beat[] = []
  for (const l of p.layers) { if (l.hidden || l.type === 'captions' || l.type === 'adjust') continue; all.push({ at: l.start, what: called(l) }); if (l.type === 'cursor') for (const m of l.moves) if (m.action === 'click') all.push({ at: l.start - l.trim + m.at, what: 'click' }) }
  for (const c of p.camera) all.push({ at: c.at, what: 'camera' })
  const out: Beat[] = []
  for (const b of all.filter(b => b.at >= 0 && b.at < p.settings.duration).sort((a, b) => a.at - b.at)) { const last = out.at(-1); if (last && b.at - last.at < 0.2) last.what += ` + ${b.what}`; else out.push({ ...b }) }
  return out
}
/** The video in parts: its own sections if it has them, otherwise wherever most of the picture is replaced. */
function scenes(p: Project) {
  const end = p.settings.duration, marks = [...p.markers].filter(m => m.at < end - 0.1).sort((a, b) => a.at - b.at)
  let edges = marks.map(m => ({ at: m.at, name: m.name }))
  if (!edges.length) {
    const on = (t: number) => new Set(p.layers.filter(l => !l.hidden && !['captions', 'adjust', 'cursor'].includes(l.type) && l.start <= t && l.start + l.duration > t).map(l => l.id))
    for (const t of [...new Set(p.layers.map(l => l.start))].sort((a, b) => a - b)) { if (t < 0.05 || t > end - 0.3) continue; const a = on(t - 0.05), b = on(t + 0.05), kept = [...b].filter(x => a.has(x)).length; if (b.size && kept / Math.max(a.size, b.size) < 0.5 && t - (edges.at(-1)?.at ?? 0) >= 1) edges.push({ at: t, name: '' }) }
  }
  if (!edges.length || edges[0].at > 0.05) edges = [{ at: 0, name: '' }, ...edges]
  return edges.map((e, i) => ({ ...e, to: edges[i + 1]?.at ?? end }))
}

export function recipeOf(raw: Project, said: Word[] | null = null): string {
  const p = resolve(raw), s = p.settings, W = s.width, H = s.height, D = s.duration, short = Math.min(W, H), seen = p.layers.filter(l => !l.hidden), beats = beatsOf(p), gaps = beats.slice(1).map((b, i) => b.at - beats[i].at)
  const of = <T extends Layer['type']>(t: T) => seen.filter((l): l is LayerOf<T> => l.type === t), out: string[] = [], head = (t: string, lines: (string | false | null | undefined)[]) => { const l = lines.filter(Boolean) as string[]; if (l.length) out.push(`## ${t}`, ...l, '') }
  const g = s.look, grade = (g: NonNullable<typeof s.look>) => Object.entries(g).filter(([, v]) => typeof v === 'number' && v !== 0 || typeof v === 'string' && v).map(([k, v]) => k === 'lut' || k === 'assetId' ? 'a color table' : `${k} ${v}`).join(', ')

  head('The video', [`- ${r1(D)} seconds, ${W}x${H} (${W > H ? 'wide' : W < H ? 'tall' : 'square'}), ${s.fps} frames a second, exported at ${s.loudness ? `${s.loudness} LUFS` : 'the loudness of the mix'}.`,
    `- Made of ${tally(seen.map(l => l.type === 'stage' ? '3D scene' : l.type)) || 'nothing yet'}, with ${p.camera.length} camera moves and ${p.audio.length} sound clips.`,
    `- Wallpaper: ${s.background.assetId ? 'a picture' : `gradient ${s.background.colors.join(' to ')} at ${s.background.angle}°`}${s.background.dim ? `, darkened by ${pct(s.background.dim)}` : ''}. ${s.desktop.bar ? `With a ${s.desktop.style === 'mac' ? 'Mac menu bar' : 'Windows taskbar'}.` : 'No system bar.'} Windows look like ${s.desktop.style === 'mac' ? 'macOS' : 'Windows'}.`])

  const open = beats.filter(b => b.at < 3), parts = Math.min(8, Math.max(1, Math.round(D / 5)))
  head('Rhythm', [beats.length > 1 && `- Something new happens ${beats.length} times: every ${r1(D / beats.length)} seconds on average, usually ${r1(mid(gaps))} seconds apart. Closest ${r2(Math.min(...gaps))} s, longest hold ${r1(Math.max(...gaps, D - beats.at(-1)!.at))} s.`,
    `- First 3 seconds: ${open.length ? open.slice(0, 8).map(b => `${r2(b.at)}s ${b.what}`).join(' → ') : 'nothing new'}.`,
    `- New things in each ${r1(D / parts)} seconds: ${Array.from({ length: parts }, (_, i) => beats.filter(b => b.at >= i * D / parts && b.at < (i + 1) * D / parts).length).join(', ')}.`])

  const parts2 = scenes(p)
  head('Scene by scene', some(parts2, 40, sc => {
    const news = seen.filter(l => l.start >= sc.at - 0.01 && l.start < sc.to - 0.01 && l.type !== 'captions').sort((a, b) => a.start - b.start), cams = p.camera.filter(c => c.at >= sc.at - 0.01 && c.at < sc.to - 0.01), snd = p.audio.filter(c => c.start >= sc.at - 0.01 && c.start < sc.to - 0.01), words = said?.filter(w => w.start >= sc.at && w.start < sc.to).map(w => w.text).join(' ')
    return [`- **${r1(sc.at)}s to ${r1(sc.to)}s${sc.name ? `, ${sc.name}` : ''}** (${r1(sc.to - sc.at)} s)`, ...some(news, 10, l => { const where = place(l, W, H), does = acts(l); return `  - ${r2(l.start)}s: ${called(l)}${where ? `, ${where}` : ''}, for ${r1(l.duration)} s${does ? `. It ${does}` : ''}.` }).map(x => x.startsWith('- ') ? `  ${x}` : x),
      ...(cams.length ? [`  - Camera: ${cams.slice(0, 8).map(c => `${r2(c.at)}s to ${r2(c.zoom)}× in ${r2(c.duration)} s`).join(', ')}.`] : []), ...(snd.length ? [`  - Sound: ${snd.slice(0, 10).map(c => `${r2(c.start)}s ${quote(c.name || p.assets.find(a => a.id === c.assetId)?.name || 'sound', 30)}`).join(', ')}.`] : []), ...(words ? [`  - Said: ${quote(words, 220)}`] : [])].join('\n')
  }))

  // Pieces of text that look the same are one treatment.
  const kinds = new Map<string, LayerOf<'text'>[]>()
  for (const t of of('text')) { const k = [t.font, t.weight, Math.round(t.size * t.scale / short * 50), t.color, t.background].join(); kinds.set(k, [...kinds.get(k) ?? [], t]) }
  const cap = of('captions')[0]
  head('Text', [...some([...kinds.values()].sort((a, b) => b.length - a.length), 10, list => { const t = list[0]; return `- ${list.length} ${list.length === 1 ? 'piece' : 'pieces'} of ${t.font} at weight ${t.weight}, ${r1(t.size * t.scale / short * 100)}% of the short side tall (${Math.round(t.size * t.scale)} px), ${t.color}${t.background !== 'transparent' ? ` on a ${t.background} box with ${t.radius} px corners and ${t.padding} px padding` : ''}. Usually ${place(t, W, H)}, ${mid(list.map(x => x.text.trim().split(/\s+/).length))} words, on screen ${r1(mid(list.map(x => x.duration)))} s. In: ${tally(list.map(x => x.enter.preset))}; out: ${tally(list.map(x => x.exit.preset))}. For example ${quote(t.text)}.` }),
    cap && `- Captions: look "${cap.look}", ${cap.font}, ${r1(cap.size / short * 100)}% of the short side (${cap.size} px), ${cap.color} with ${cap.activeColor} on the spoken word, outline ${cap.outline}${cap.background !== 'transparent' ? `, on ${cap.background}` : ''}${cap.uppercase ? ', all capitals' : ''}, about ${cap.perCaption} letters at a time, ${place(cap, W, H)}.`])

  const zooms = p.camera.map(c => c.zoom), cgaps = p.camera.slice(1).map((c, i) => c.at - p.camera[i].at)
  head('Camera', [p.camera.length ? `- ${p.camera.length} moves, usually ${r2(mid(p.camera.map(c => c.duration)))} s long${cgaps.length ? ` and ${r1(mid(cgaps))} s apart` : ''}. Zoom from ${r2(Math.min(...zooms))}× to ${r2(Math.max(...zooms))}×, usually ${r2(mid(zooms))}×.` : '- The camera never moves: all movement comes from the layers.',
    p.camera.length > 0 && `- Movement curves: ${tally(p.camera.map(c => String(c.ease)))}.`, p.camera.some(c => c.shake) && `- ${p.camera.filter(c => c.shake).length} moves shake, up to ${Math.max(...p.camera.map(c => c.shake))}.`, p.camera.some(c => c.orbit || c.tilt || c.roll) && '- Some moves turn around the scene (orbit, tilt or roll).', !!s.handheld && `- Constant handheld movement of ${s.handheld}.`])
  const ins = seen.filter(l => l.enter.preset !== 'none'), outs = seen.filter(l => l.exit.preset !== 'none'), anim = seen.flatMap(l => l.animations), fx = seen.flatMap(l => l.effects)
  head('Motion', [ins.length > 0 && `- Things come in with ${tally(ins.map(l => l.enter.preset))}, usually over ${r2(mid(ins.map(l => l.enter.duration)))} s.`, outs.length > 0 && `- Things leave with ${tally(outs.map(l => l.exit.preset))}, usually over ${r2(mid(outs.map(l => l.exit.duration)))} s.`, ins.length + outs.length === 0 && seen.length > 0 && '- Things appear and disappear at once, as hard cuts.',
    anim.length > 0 && `- ${anim.length} animations of ${tally(anim.map(a => a.prop))}, usually ${r2(mid(anim.map(a => a.duration)))} s, with ${tally(anim.map(a => String(a.ease)))}.`, fx.length > 0 && `- Accents: ${tally(fx.map(e => e.preset))}.`])

  const colors = new Map<string, number>(), note = (c: unknown, n: number) => { if (typeof c === 'string' && /^#[0-9a-f]{6}/i.test(c)) { const k = c.slice(0, 7).toLowerCase(); colors.set(k, (colors.get(k) ?? 0) + n) } }
  s.background.colors.forEach(c => note(c, D / 2)); for (const l of seen) for (const k of ['color', 'background', 'fill', 'stroke', 'activeColor'] as const) if (k in l) note((l as unknown as Record<string, unknown>)[k], l.duration)
  const graded = seen.filter(l => l.grade)
  head('Color', [colors.size > 0 && `- Used most, in order: ${[...colors].sort((a, b) => b[1] - a[1]).slice(0, 8).map(c => c[0]).join(', ')}.`, g && `- The whole picture is corrected: ${grade(g) || 'no change'}.`, ...some(graded, 6, l => `- ${called(l)} is corrected: ${grade(l.grade!)}.`)])

  const asset = (id: string) => p.assets.find(a => a.id === id), music = p.audio.filter(c => !c.voice && c.duration >= 8), voice = p.audio.filter(c => c.voice), hits = p.audio.filter(c => !c.voice && c.duration < 8), named = (c: { name: string; assetId: string }) => quote(c.name || asset(c.assetId)?.name || 'sound', 40)
  const near = hits.map(c => { const b = beats.reduce<Beat | null>((a, b) => !a || Math.abs(b.at - c.start) < Math.abs(a.at - c.start) ? b : a, null); return b ? c.start - b.at : 9 }).filter(d => Math.abs(d) <= 0.5)
  head('Sound', [...some(music, 6, c => `- Long sound ${named(c)} from ${r1(c.start)}s for ${r1(c.duration)} s at volume ${r2(c.volume)}${c.duck ? `, ${c.duck} dB quieter under speech` : ''}${c.fadeIn ? `, fading in over ${r1(c.fadeIn)} s` : ''}${c.fadeOut ? `, fading out over ${r1(c.fadeOut)} s` : ''}.`),
    hits.length > 0 && `- ${hits.length} short sounds, one every ${r1(D / hits.length)} s, usually at volume ${r2(mid(hits.map(c => c.volume)))}: ${tally(hits.map(named))}.`, near.length > 0 && `- ${near.length} of them land on something that happens on screen, usually ${Math.abs(mid(near)) < 0.03 ? 'exactly with it' : `${r2(Math.abs(mid(near)))} s ${mid(near) < 0 ? 'before' : 'after'} it`}.`,
    voice.length > 0 && `- ${voice.length} voice ${voice.length === 1 ? 'clip' : 'clips'}, ${r1(voice.reduce((n, c) => n + c.duration, 0))} s in all.`, said && said.length > 0 && `- ${Math.round(said.length / Math.max(1, said.reduce((n, w) => n + w.end - w.start, 0)) * 60)} words a minute while someone speaks. It opens with ${quote(groups(said, 120)[0].map(w => w.text).join(' '), 120)}.`, !p.audio.length && !of('video').some(v => asset(v.assetId)?.hasAudio) && '- There is no sound.'])

  const text = out.join('\n').trim()
  return text.length > 24000 ? `${text.slice(0, text.lastIndexOf('\n', 24000))}\n- …shortened` : text
}
/** The same for a video that was only watched, from what could be measured in it. */
export function recipeFrom(a: { title: string; by: string; site: string; url: string; seconds: number; width: number; height: number; fps: number; tempo: number; cuts: number[] }, pace: { shots: { count: number; average: number; middle: number; shortest: number; longest: number }; pace: { from: number; to: number; cuts: number }[] }, said: Word[] | null): string {
  const edges = [0, ...a.cuts, a.seconds], s = pace.shots
  return [`## The video`, `- ${quote(a.title, 120)}${a.by ? ` by ${quote(a.by)}` : ''}, watched at ${a.url}. Learn from it, don't copy its words, pictures or music.`, `- ${r1(a.seconds)} seconds, ${a.width > a.height ? 'wide' : a.width < a.height ? 'tall' : 'square'}, ${r1(a.fps)} frames a second.`, '',
    `## Rhythm`, `- ${s.count} shots, ${s.average} s on average, usually ${s.middle} s. Shortest ${s.shortest} s, longest ${s.longest} s.`, `- Cuts in each ${r1(pace.pace[0]?.to ?? a.seconds)} seconds: ${pace.pace.map(x => x.cuts).join(', ')}.`, `- First cut at ${a.cuts[0] ?? 'none'}${a.cuts.length ? ' s' : ''}.`, ...(a.tempo ? [`- If there is music, its tempo is about ${a.tempo} beats a minute, one every ${r2(60 / a.tempo)} s.`] : []), '',
    `## Shot by shot`, ...some(edges.slice(0, -1).map((t, i) => [t, edges[i + 1]]), 60, ([from, to]) => { const words = said?.filter(w => w.start >= from && w.start < to).map(w => w.text).join(' '); return `- ${r2(from)}s to ${r2(to)}s (${r2(to - from)} s)${words ? `, said: ${quote(words, 160)}` : ''}` }),
    ...(said?.length ? ['', '## Speech', `- ${Math.round(said.length / Math.max(1, said.reduce((n, w) => n + w.end - w.start, 0)) * 60)} words a minute while someone speaks, ${pct(said.reduce((n, w) => n + w.end - w.start, 0) / a.seconds)} of the video.`] : [])].join('\n')
}
