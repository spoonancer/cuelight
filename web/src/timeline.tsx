import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from 'react'
import { AppWindow, AudioLines, Bell, Code, Eye, EyeOff, Flag, Globe, Image, Layers, Link2, LoaderCircle, Lock, LockOpen, Magnet, MessageCircle, Mic, MousePointer2, Music, Scissors, Shapes, Square, Terminal, Type, Video, Volume2, VolumeX, X, ZoomIn, ZoomOut, Captions, Box, PersonStanding, SlidersHorizontal } from 'lucide-react'
import { applyEdits, type Edit } from '../../shared/edits.ts'
import type { AudioClip, Layer, Track } from '../../shared/schema.ts'
import { actionsOf, endOf } from '../../shared/motion.ts'
import { trackOf } from '../../shared/tracks.ts'
import { cutRange, setRange, edit, current, importFiles, keyName, notify, placeAsset, preview, select, selectAll, setApp, togglePick, useApp, useView } from './client.ts'
import { player, startVoice, stopVoice } from './player.ts'
import { openSound, useSound } from './sound.tsx'
import { useCanvasKey, useWindow } from './workspace.tsx'

export const ICONS = { text: Type, image: Image, video: Video, terminal: Terminal, browser: Globe, chat: MessageCircle, code: Code, notification: Bell, shape: Shapes, cursor: MousePointer2, captions: Captions, adjust: SlidersHorizontal, character: PersonStanding, stage: Box }
const KINDS = { text: 'Text', image: 'Pictures', video: 'Videos', terminal: 'Terminals', browser: 'Browsers', chat: 'Chats', code: 'Code', notification: 'Alerts', shape: 'Shapes', cursor: 'Mouse', captions: 'Captions', adjust: 'Adjustments', character: 'Characters', stage: '3D scenes' }
export const clock = (t: number) => { const s = Math.floor(t + 1e-6); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${String(Math.floor((t - s + 1e-6) * 100)).padStart(2, '0')}` }
const r = (n: number) => Math.round(n * 1000) / 1000
const label = (l: Layer) => l.name || (l.type === 'text' ? l.text.split('\n')[0] : l.type === 'terminal' ? l.title : l.type === 'browser' ? l.tab : l.type === 'chat' ? l.contact : l.type === 'code' ? l.filename : l.type === 'notification' ? l.title : l.type === 'cursor' ? 'Mouse' : l.type === 'character' ? l.cast.name : l.type === 'stage' ? '3D scene' : l.type === 'adjust' ? 'Adjustment' : l.type)
const NAME = 132, ROW = 36, SOUND = 40, RULER = 26, SECTIONS = 26

export function split() {
  const v = document.body.dataset.selected, t = r(player.time)
  if (v) void edit([{ op: v.startsWith('a:') ? 'split_audio' : 'split_layer', id: v.slice(2), at: t }], 'Split')
  else notify('Select something on the timeline first, then split it at the playhead.')
}

type Row = { key: string; name: string; Icon: typeof Type; id?: string; height: number; track?: Track }

export function Timeline() {
  const view = useView()!, app = useApp(), here = useWindow(), { project: p, selected, picks } = view, length = p.settings.duration
  const scroller = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null)
  // 0 means the whole video fits, and keeps fitting as the window or the video changes.
  const [scale, setScale] = useState(0), [wide, setWide] = useState(900), [recording, setRecording] = useState(false), [dragging, setDragging] = useState(false), [lassoBox, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null), lassoing = useRef(false), [aim, setAim] = useState<{ id: string; row: number } | null>(null)
  const fit = Math.max(0.5, (wide - NAME - 24) / length), still = useRef(0)
  // The scale holds still during a drag, even as the video gets longer.
  if (!dragging) still.current = scale || fit
  const px = still.current, most = Math.max(400, fit)
  const goal = useRef<{ time: number; x: number } | null>(null), making = useSound()?.working
  useEffect(() => { const o = new (here as typeof window).ResizeObserver(([e]) => setWide(e.contentRect.width)); o.observe(scroller.current!); return () => o.disconnect() }, [here])
  useEffect(() => setScale(0), [p.id])
  useEffect(() => {
    const place = () => {
      head.current!.style.transform = `translateX(${player.time * px}px)`
      const s = scroller.current!, x = player.time * px, seen = s.clientWidth - NAME
      if (player.playing && app.follow && (x > s.scrollLeft + seen - 60 || x < s.scrollLeft)) s.scrollLeft = Math.max(0, x - 60)
    }
    place(); return player.on(place)
  }, [px, app.follow])

  /** Zooms while keeping one moment still: the one under the pointer, or the playhead when it's in view. */
  const zoomTo = (next: number, clientX?: number) => {
    const s = scroller.current!, at = Math.min(most, next), pointer = clientX === undefined ? null : clientX - s.getBoundingClientRect().left - NAME
    const seen = s.clientWidth - NAME, head = player.time * px - s.scrollLeft, x = pointer ?? (head >= 0 && head <= seen ? head : seen / 2)
    goal.current = { time: (s.scrollLeft + x) / px, x }; setScale(at <= fit * 1.001 ? 0 : at)
  }
  useLayoutEffect(() => { if (goal.current) { scroller.current!.scrollLeft = goal.current.time * px - goal.current.x; goal.current = null } }, [px])
  const zoomer = useRef(zoomTo); zoomer.current = zoomTo
  const now = useRef(px); now.current = px
  useEffect(() => {
    const s = scroller.current!, wheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomer.current(now.current * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.01), e.clientX) } }
    s.addEventListener('wheel', wheel, { passive: false }); return () => s.removeEventListener('wheel', wheel)
  }, [])

  // While something is dragged every other clip keeps its row, so nothing jumps about under the pointer.
  const fresh = useMemo(() => ({ tracks: p.tracks, on: new Map([...p.layers, ...p.audio].map(x => [x.id, x.track])) }), [p.tracks, p.layers, p.audio])
  const held = useRef(fresh); if (!dragging) held.current = fresh
  const lanes = held.current, pictures = lanes.tracks.filter(t => t.kind === 'video').reverse(), sounds = lanes.tracks.filter(t => t.kind === 'audio')
  const rows: Row[] = [{ key: 'camera', name: 'Camera', Icon: AppWindow, height: ROW },
    ...pictures.map((track): Row => {
      const on = p.layers.filter(l => lanes.on.get(l.id) === track.id), type = on[0]?.type, same = on.every(l => l.type === type)
      return { key: track.id, track, height: ROW, id: on.length === 1 ? on[0].id : undefined, name: track.name || (on.length === 1 ? label(on[0]) : !on.length ? 'Empty' : same && type ? KINDS[type] : 'Mixed'), Icon: same && type ? ICONS[type] : Layers }
    }), ...sounds.map((track, i): Row => ({ key: track.id, track, name: track.name || (sounds.length > 1 ? `Sound ${i + 1}` : 'Sound'), Icon: Music, height: SOUND }))]
  const top = (i: number) => rows.slice(0, i).reduce((n, x) => n + x.height, 0), rowOf = new Map(rows.map((x, i) => [x.track?.id, i]))
  const place = (id: string) => top(aim?.id === id ? aim.row : rowOf.get(lanes.on.get(id)) ?? 1), layerTop = place, soundTop = place
  const flip = (t: Track, k: 'hidden' | 'muted' | 'locked', label: string) => { if (k !== 'muted' && !t[k]) selectAll(picks.filter(id => [...p.layers, ...p.audio].find(x => x.id === id)?.track !== t.id)); void edit([{ op: 'update_track', id: t.id, patch: { [k]: !t[k] } }], label) }
  const legs = useMemo(() => actionsOf(p).legs, [p])
  const sections = [...p.markers].sort((a, b) => a.at - b.at)

  // Brings whatever was picked on the stage into view.
  useEffect(() => {
    const s = scroller.current!, el = selected && s.querySelector<HTMLElement>(`[data-id="${CSS.escape(selected)}"]`)
    if (!el || dragging || lassoing.current || picks.length > 1) return
    const c = el.getBoundingClientRect(), v = s.getBoundingClientRect(), under = RULER + (sections.length ? SECTIONS : 0)
    if (c.top < v.top + under) s.scrollTop -= v.top + under - c.top + 6; else if (c.bottom > v.bottom) s.scrollTop += c.bottom - v.bottom + 14
    if (c.right < v.left + NAME + 10) s.scrollLeft -= v.left + NAME - c.left + 40; else if (c.left > v.right - 10) s.scrollLeft += c.left - v.right + Math.min(c.width, 200) + 40
  }, [selected])

  /** The beats of a sound that were found, where they fall on the timeline. */
  const beatsOf = (c: AudioClip) => p.assets.find(a => a.id === c.assetId)?.beats?.map(b => b - c.offset + c.start).filter(t => t >= c.start && t <= c.start + c.duration) ?? []
  const snaps = (skip: string[]) => [0, length, player.time, ...p.markers.filter(m => !skip.includes(m.id)).map(m => m.at), ...[...p.layers, ...p.audio].filter(x => !skip.includes(x.id)).flatMap(x => [x.start, x.start + x.duration]), ...p.audio.filter(c => !skip.includes(c.id)).flatMap(beatsOf)]
  /** A clip that ends after the video makes the video longer. */
  const grow = (edits: Edit[], ids: string[]): Edit[] => {
    const q = applyEdits(p, edits), end = Math.max(0, ...[...q.layers, ...q.audio].filter(x => ids.includes(x.id)).map(x => x.start + x.duration), ...q.camera.filter(x => ids.includes(x.id)).map(x => x.at + x.duration))
    return end > length + 0.001 ? [...edits, { op: 'set_project', patch: { duration: Math.ceil(end * 100 - 1e-6) / 100 } }] : edits
  }
  /** How far left some clips can go before one of them, or sound linked to them, reaches the start. */
  const room = (ids: string[]) => Math.min(...[...p.layers, ...p.audio].filter(x => ids.includes(x.id) || ('link' in x && x.link && ids.includes(x.link)) || p.audio.some(c => c.link === x.id && ids.includes(c.id))).map(x => x.start))
  /** Moves every selected block by the same amount, stopping when the first reaches the start. */
  const together = (dt: number): Edit[] => {
    const l = p.layers.filter(x => picks.includes(x.id)), a = p.audio.filter(x => picks.includes(x.id)), c = p.camera.filter(x => picks.includes(x.id)), k = p.markers.filter(x => picks.includes(x.id))
    const d = Math.max(dt, -Math.min(room(picks), ...c.map(x => x.at), ...k.map(x => x.at)))
    return [...l.map((x): Edit => ({ op: 'update_layer', id: x.id, patch: { start: r(x.start + d) } })), ...a.map((x): Edit => ({ op: 'update_audio', id: x.id, patch: { start: r(x.start + d) } })), ...c.map((x): Edit => ({ op: 'update_camera', id: x.id, patch: { at: r(x.at + d) } })), ...k.map((x): Edit => ({ op: 'update_marker', id: x.id, patch: { at: r(x.at + d) } }))]
  }
  /** Shift adds or removes. A block that is already part of a selection moves the whole selection. */
  function grab(e: PointerEvent, id: string, edges: number[], change: (dt: number) => Edit[], label: string) {
    if (e.button) return
    const c = [...p.layers, ...p.audio].find(x => x.id === id)
    if (c && trackOf(p, c)?.locked) return
    if (e.shiftKey) { e.stopPropagation(); return togglePick(id) }
    if (picks.length < 2 || !picks.includes(id)) return drag(e, id, edges, change, label, [id], c && ('type' in c ? 'video' : 'audio'))
    const all = [...p.layers, ...p.audio].filter(x => picks.includes(x.id)).flatMap(x => [x.start, x.start + x.duration]).concat(p.camera.filter(x => picks.includes(x.id)).map(x => x.at))
    drag(e, id, all, together, `Move ${picks.length} items`, picks)
  }
  function drag(e: PointerEvent, id: string, edges: number[], change: (dt: number) => Edit[], label: string, group: string[] = [id], kind?: Track['kind']) {
    if (e.button) return
    e.stopPropagation(); if (group.length < 2) select(id)
    const s = scroller.current!, x0 = e.clientX + s.scrollLeft, el = e.currentTarget as HTMLElement, points = snaps(group), began = e.clientX
    /** Dragging up or down puts a clip on another track, or on a new one past the last. */
    const made = `t-${Math.random().toString(36).slice(2, 7)}`, body = el.closest('.body')!, own = kind && rows.findIndex(x => x.track && x.track.id === [...p.layers, ...p.audio].find(x => x.id === id)?.track)
    const across = (m: globalThis.PointerEvent): Edit[] => {
      if (!kind || own === undefined || own < 0) return []
      const y = m.clientY - body.getBoundingClientRect().top - 2, mine = rows.flatMap((x, i) => x.track?.kind === kind ? [i] : []), first = mine[0], end = mine.at(-1)!
      const over = rows.findIndex((x, i) => y < top(i) + x.height), row = over < 0 ? rows.length : over, target = rows[row]?.track, op = kind === 'video' ? 'update_layer' : 'update_audio'
      if (kind === 'video' ? row < first && mine.length : row > end) {
        setAim({ id, row: kind === 'video' ? first - 1 : end + 1 })
        return [{ op: 'add_track', track: { id: made, kind, auto: true } }, { op, id, patch: { track: made } }]
      }
      if (row === own || !target || target.kind !== kind || target.locked || target.hidden) { setAim(null); return [] }
      setAim({ id, row }); return [{ op, id, patch: { track: target.id } }]
    }
    let edits: Edit[] | null = null, last: globalThis.PointerEvent | null = null, raf = 0
    el.setPointerCapture(e.pointerId); setDragging(true)
    const move = (m: globalThis.PointerEvent) => {
      // The whole window is listened to, so anything that isn't this press is left out.
      if (m.pointerId !== e.pointerId || !m.buttons) return
      last = m
      // Changing track moves the block within the page, which makes the browser let go of it.
      if (el.isConnected && !el.hasPointerCapture(e.pointerId)) try { el.setPointerCapture(e.pointerId) } catch { /* already released */ }
      if (!edits && Math.hypot(m.clientX - began, kind ? m.clientY - e.clientY : 0) < 4) return
      let dt = (m.clientX + s.scrollLeft - x0) / px, best = 7 / px
      const free = dt
      if (app.snap && !m.altKey) for (const edge of edges) for (const s of points) { const off = s - edge - free; if (Math.abs(off) < best) { best = Math.abs(off); dt = free + off } }
      try { edits = grow([...change(dt), ...across(m)], group); preview(edits) } catch { /* out of range */ }
    }
    // Holding a clip at either side keeps the timeline moving.
    const glide = () => {
      raf = requestAnimationFrame(glide)
      if (!edits || !last) return
      const v = s.getBoundingClientRect(), over = last.clientX > v.right - 36 ? last.clientX - v.right + 36 : last.clientX < v.left + NAME + 20 ? last.clientX - v.left - NAME - 20 : 0
      if (!over) return
      const was = s.scrollLeft; s.scrollLeft += Math.max(-14, Math.min(14, over / 3)); if (s.scrollLeft !== was) move(last)
    }
    raf = requestAnimationFrame(glide)
    const end = (m: globalThis.PointerEvent) => {
      if (m.pointerId !== e.pointerId) return
      cancelAnimationFrame(raf)
      here.removeEventListener('pointermove', move); here.removeEventListener('pointerup', end); here.removeEventListener('pointercancel', end)
      if (edits && m.type === 'pointerup') void edit(edits, label); else if (edits) preview(null); else if (group.length > 1) select(id)
      setDragging(false); setAim(null)
    }
    here.addEventListener('pointermove', move); here.addEventListener('pointerup', end); here.addEventListener('pointercancel', end)
  }
  /** Dragging over empty space draws a box around blocks; a plain click moves the playhead. */
  function lasso(e: PointerEvent) {
    if (e.button) return
    const el = e.currentTarget as HTMLElement, s = scroller.current!, at = (m: { clientX: number; clientY: number }) => { const b = el.getBoundingClientRect(); return { x: m.clientX - b.left, y: m.clientY - b.top } }
    const from = at(e), had = e.shiftKey ? picks : [], blocks = [...el.querySelectorAll<HTMLElement>('.clip:not(.fixed)')].map(c => ({ id: c.dataset.id!, l: c.offsetLeft, t: c.offsetTop, r: c.offsetLeft + c.offsetWidth, b: c.offsetTop + c.offsetHeight }))
    let last: globalThis.PointerEvent | null = null, on = false, raf = 0
    el.setPointerCapture(e.pointerId)
    const move = (m: globalThis.PointerEvent) => {
      last = m
      const to = at(m); if (!on && Math.hypot(to.x - from.x, to.y - from.y) < 4) return
      on = true
      const l = Math.max(0, Math.min(from.x, to.x)), t = Math.max(0, Math.min(from.y, to.y)), right = Math.min(el.offsetWidth, Math.max(from.x, to.x)), b = Math.min(el.offsetHeight, Math.max(from.y, to.y))
      setBox({ left: l, top: t, width: right - l, height: b - t })
      const hit = blocks.filter(c => c.l < right && c.r > l && c.t < b && c.b > t).map(c => c.id), next = [...had.filter(id => !hit.includes(id)), ...hit], now = current()!.picks
      if (next.length !== now.length || next.some((id, i) => id !== now[i])) selectAll(next)
    }
    const glide = () => {
      raf = requestAnimationFrame(glide); if (!on || !last) return
      const v = s.getBoundingClientRect(), push = (p: number, lo: number, hi: number) => p > hi - 24 ? Math.min(12, (p - hi + 24) / 3) : p < lo + 10 ? Math.max(-12, (p - lo - 10) / 3) : 0, x = s.scrollLeft, y = s.scrollTop
      s.scrollLeft += push(last.clientX, v.left + NAME, v.right); s.scrollTop += push(last.clientY, v.top + RULER + (sections.length ? SECTIONS : 0), v.bottom)
      if (s.scrollLeft !== x || s.scrollTop !== y) move(last)
    }
    raf = requestAnimationFrame(glide); lassoing.current = true
    const end = (m: globalThis.PointerEvent) => {
      cancelAnimationFrame(raf); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end); setBox(null); lassoing.current = false
      if (!on && m.type === 'pointerup' && !e.shiftKey) { select(null); player.seek(from.x / px) }
    }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end)
  }
  /** Pressing the ruler moves the playhead there. */
  function scrub(e: PointerEvent) {
    if (e.button) return
    const el = e.currentTarget as HTMLElement, go = (x: number) => player.seek((x - el.getBoundingClientRect().left) / px)
    select(null); el.setPointerCapture(e.pointerId); go(e.clientX)
    const move = (m: globalThis.PointerEvent) => go(m.clientX), end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end)
  }
  async function voice() {
    if (!recording) { if (await startVoice()) setRecording(true); return }
    setRecording(false)
    const v = await stopVoice()
    if (v) for (const a of await importFiles([v.file])) await placeAsset(a, v.at, { voice: true })
  }
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 300].find(s => s * px >= 64) ?? 600
  const sel = p.layers.some(l => l.id === selected) ? `l:${selected}` : p.audio.some(a => a.id === selected) ? `a:${selected}` : ''
  useEffect(() => { document.body.dataset.selected = sel }, [sel])

  const clip = (o: { id: string; kind: string; name: string; at: number; long: number; y: number; h?: number; Icon?: typeof Type; words?: string; off?: boolean; fixed?: boolean; linked?: boolean; move: (dt: number) => Edit[]; left?: (dt: number) => Edit[]; right: (dt: number) => Edit[]; children?: ReactNode }) => {
    const w = Math.max(10, o.long * px - 1), end = o.at + o.long, on = picks.includes(o.id)
    return <button key={o.id} data-id={o.id} className={`clip ${o.kind} ${on ? 'on' : ''} ${o.off ? 'off' : ''} ${o.fixed ? 'fixed' : ''}`} style={{ left: o.at * px, width: w, top: o.y + 3, height: (o.h ?? ROW) - 6 }} title={`${o.name}\n${clock(o.at)} to ${clock(end)}`} aria-label={o.name}
      aria-pressed={on} onPointerDown={e => grab(e, o.id, [o.at, end], o.move, `Move ${o.name}`)}>
      {o.children}{o.Icon && w > 34 && <o.Icon />}{o.linked && w > 34 && <Link2 />}{w > (o.Icon || o.linked ? 60 : 34) && <span>{o.words ?? o.name}</span>}
      {w > 26 && !o.fixed && <>{o.left && <i className="edge left" onPointerDown={e => drag(e, o.id, [o.at], o.left!, `Trim ${o.name}`)} />}<i className="edge right" onPointerDown={e => drag(e, o.id, [end], o.right, `Trim ${o.name}`)} /></>}
    </button>
  }

  /** Where two pieces of footage or sound touch, and are both wide enough to grab. */
  const seams = [...p.layers.filter(l => l.type === 'video' && l.freeze === null), ...p.audio].flatMap(a => {
    const sound = 'assetId' in a && !('type' in a), end = a.start + a.duration, b = (sound ? p.audio : p.layers).find(x => x.track === a.track && x.id !== a.id && Math.abs(x.start - end) < 0.06)
    return b && (sound || 'type' in b && b.type === 'video' && b.freeze === null) && !trackOf(p, a)?.locked && Math.min(a.duration, b.duration) * px > 40 ? [{ id: a.id, at: end, y: place(a.id), h: sound ? SOUND : ROW }] : []
  })
  return <section className="timeline" aria-label="Timeline">
    <div className="tools">
      <button onClick={split} title="Split at the playhead (S or C)" aria-label="Split"><Scissors /><span>Split</span></button>
      <button onClick={() => edit([{ op: 'add_marker', marker: { at: r(player.time), name: 'Section' } }], 'Add section')} title="Mark a new section at the playhead (M)" aria-label="Section"><Flag /><span>Section</span></button>
      <button className={recording ? 'live' : ''} onClick={voice} title="Record your voice from the playhead" aria-label={recording ? 'Stop recording' : 'Record voice'}>{recording ? <Square /> : <Mic />}<span>{recording ? 'Stop recording' : 'Record voice'}</span></button>
      <button onClick={() => openSound('effect')} title="Generate a sound effect, music or a voiceover" aria-label="Generate sound"><AudioLines /><span>Generate sound</span></button>
      {view.range && <><button title="Cut the marked part out of the whole video and close the gap" aria-label="Cut out the marked part" onClick={() => cutRange(false)}><Scissors /><span>Cut out marked part</span></button><button className="icon" aria-label="Clear the marked part" title="Clear the marked part (X)" onClick={() => setRange(null)}><X /></button></>}
      <div className="making" role="status">{!!making?.length && <><LoaderCircle className="spin" />{making.length === 1 ? `Generating ${making[0].label}` : `Generating ${making.length} sounds`}</>}</div>
      <button className="icon" aria-label="Snap" aria-pressed={app.snap} title={app.snap ? 'Snapping is on' : 'Snapping is off'} onClick={() => setApp({ snap: !app.snap })}><Magnet /></button>
      <div className="zoom"><button className="icon" aria-label="Zoom out" title="Zoom out" disabled={!scale} onClick={() => zoomTo(px / 1.5)}><ZoomOut /></button>
        <input type="range" aria-label="Zoom" min={0} max={1} step={0.001} value={most > fit ? Math.log(px / fit) / Math.log(most / fit) : 0} onChange={e => zoomTo(fit * Math.pow(most / fit, +e.target.value))} />
        <button className="icon" aria-label="Zoom in" title="Zoom in" disabled={px >= most} onClick={() => zoomTo(px * 1.5)}><ZoomIn /></button>
        <button disabled={!scale} title="Show the whole video" onClick={() => zoomTo(0)}>Fit</button></div>
    </div>
    <div className="scroll" ref={scroller}>
      <div className="rows" style={{ width: NAME + length * px + 20 }}>
        <div className="heads" style={{ height: RULER + (sections.length ? SECTIONS : 0) }}><div className="corner" />
          <div className="ruler" style={{ width: length * px, height: RULER }} onPointerDown={scrub}>
            {Array.from({ length: Math.floor(length / step + 1e-6) + 1 }, (_, i) => i * step).map(t => <span key={t} className="tick" style={{ left: t * px }}>{length * px - t * px > 34 && (step < 1 ? t.toFixed(step === 0.25 ? 2 : 1) : clock(t).slice(0, -3))}</span>)}
          </div>
          {!!sections.length && <div className="sections" style={{ width: length * px, height: SECTIONS }} onPointerDown={scrub}>{sections.map((m, i) => { const w = ((sections[i + 1]?.at ?? length) - m.at) * px
            return <button key={m.id} data-id={m.id} className={`marker ${selected === m.id ? 'on' : ''}`} style={{ left: m.at * px, width: Math.max(8, w - 2) }} title={`${m.name}\nfrom ${clock(m.at)}`} aria-label={m.name}
              onPointerDown={e => { player.seek(m.at); drag(e, m.id, [m.at], dt => [{ op: 'update_marker', id: m.id, patch: { at: r(Math.min(length, Math.max(0, m.at + dt))) } }], 'Move section') }}>{w > 26 && <span>{m.name}</span>}</button> })}</div>}
        </div>
        <div className="body">
          {rows.map(x => { const Tag = x.id ? 'button' : 'div'; const k = x.track, sound = k?.kind === 'audio', off = k && (sound ? k.muted : k.hidden), Off = sound ? off ? VolumeX : Volume2 : off ? EyeOff : Eye, act = sound ? off ? 'Unmute' : 'Mute' : off ? 'Show' : 'Hide'
            return <div className={`row ${x.id && x.id === selected ? 'on' : ''}`} key={x.key} style={{ height: x.height }}><div className="head" style={{ width: NAME }}><Tag className="name" title={x.name} onClick={x.id && !k?.locked ? e => e.shiftKey ? togglePick(x.id!) : select(x.id!) : undefined}><x.Icon /><span>{x.name}</span></Tag>
              {k && <><button className={`icon ${off ? 'set' : ''}`} aria-label={`${act} ${x.name}`} title={`${act} this track`} onClick={() => flip(k, sound ? 'muted' : 'hidden', `${act} track`)}><Off /></button><button className={`icon ${k.locked ? 'set' : ''}`} aria-label={`${k.locked ? 'Unlock' : 'Lock'} ${x.name}`} title={k.locked ? 'Unlock this track' : 'Lock this track, so nothing on it can change'} onClick={() => flip(k, 'locked', k.locked ? 'Unlock track' : 'Lock track')}>{k.locked ? <Lock /> : <LockOpen />}</button></>}</div><div className="lane" style={{ width: length * px }} /></div> })}
          <div className="clips" style={{ left: NAME, width: length * px }} onPointerDown={e => { if (e.target === e.currentTarget) lasso(e) }}
            onDragOver={e => { if (e.dataTransfer.types.includes('application/x-cuelight-file')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }}
            onDrop={e => { const a = p.assets.find(a => a.id === e.dataTransfer.getData('application/x-cuelight-file')); if (a) { e.preventDefault(); e.stopPropagation(); void placeAsset(a, Math.max(0, Math.min(length, (e.clientX - e.currentTarget.getBoundingClientRect().left) / px))) } }}>
            {p.camera.map(m => clip({ id: m.id, kind: 'camera', name: `Camera ${m.zoom.toFixed(1)}×`, words: `${m.zoom.toFixed(1)}×`, at: m.at, long: m.duration, y: 0, move: dt => [{ op: 'update_camera', id: m.id, patch: { at: r(Math.max(0, m.at + dt)) } }], right: dt => [{ op: 'update_camera', id: m.id, patch: { duration: r(Math.max(0.05, m.duration + dt)) } }] }))}
            {p.layers.map(l => { const end = l.start + l.duration, closes = endOf(p, l); return clip({ id: l.id, kind: l.type === 'stage' ? 'scene3' : l.type, name: label(l), Icon: ICONS[l.type], off: l.hidden || trackOf(p, l)?.hidden, fixed: trackOf(p, l)?.locked, at: l.start, long: l.duration, y: layerTop(l.id),
              move: dt => [{ op: 'update_layer', id: l.id, patch: { start: r(l.start + Math.max(dt, -room([l.id]))) } }],
              left: raw => { const dt = Math.min(l.duration - 0.05, Math.max(-l.start, raw, l.type === 'video' ? -l.trim : -Infinity)); return [{ op: 'update_layer', id: l.id, patch: { start: r(l.start + dt), duration: r(l.duration - dt), trim: r(Math.max(0, l.trim + dt)) } }] },
              right: dt => [{ op: 'update_layer', id: l.id, patch: { duration: r(Math.max(0.05, l.duration + dt)) } }],
              children: <>{l.type === 'cursor' && (legs.get(l.id) ?? []).map((g, i) => <b key={i} className={g.click ? 'press' : ''} style={{ left: (g.at - l.start) * px, width: Math.max(3, g.duration * px) }} />)}{closes < end && <em style={{ left: (closes - l.start) * px }} />}</> }) })}
            {p.audio.map(c => { const a = p.assets.find(a => a.id === c.assetId); return clip({ id: c.id, kind: 'sound', name: c.name || 'Sound', linked: !!c.link, off: trackOf(p, c)?.muted, fixed: trackOf(p, c)?.locked, at: c.start, long: c.duration, y: soundTop(c.id), h: SOUND, move: dt => [{ op: 'update_audio', id: c.id, patch: { start: r(c.start + Math.max(dt, -room([c.id]))) } }],
              left: raw => { const dt = Math.min(c.duration - 0.05, Math.max(-c.start, -c.offset, raw)); return [{ op: 'update_audio', id: c.id, patch: { start: r(c.start + dt), offset: r(c.offset + dt), duration: r(c.duration - dt) } }] },
              right: dt => [{ op: 'update_audio', id: c.id, patch: { duration: r(Math.min((a?.duration ?? 1e9) - c.offset, Math.max(0.05, c.duration + dt))) } }],
              children: <><Wave clip={c} width={c.duration * px} />{px > 12 && beatsOf(c).map(t => <b key={t} className="beat" style={{ left: (t - c.start) * px }} />)}</> }) })}
            {seams.map(s => <i key={s.id} className="seam" title="Drag to move this cut. Both clips stay in place." style={{ left: s.at * px, top: s.y + 3, height: s.h - 6 }} onPointerDown={e => drag(e, s.id, [s.at], dt => [{ op: 'roll_cut', id: s.id, by: r(dt) }], 'Move the cut', [s.id])} />)}
            {view.range && <div className="part" style={{ left: view.range.from * px, width: (view.range.to - view.range.from) * px }} />}
            {lassoBox && <div className="lasso" style={lassoBox} />}
          </div>
        </div>
        <div className="playhead" ref={head} style={{ left: NAME }} />
      </div>
    </div>
  </section>
}

function Wave({ clip, width }: { clip: AudioClip; width: number }) {
  const buffer = useSyncExternalStore(player.on, () => player.buffer(clip.assetId)), ref = useRef<HTMLCanvasElement>(null), alive = useCanvasKey(ref)
  const w = Math.max(1, Math.min(4000, Math.round(width)))
  useEffect(() => {
    const c = ref.current!, x = c.getContext('2d')!
    x.clearRect(0, 0, w, 28)
    if (!buffer) return
    const d = buffer.getChannelData(0), from = clip.offset * buffer.sampleRate, per = clip.duration * buffer.sampleRate / w
    x.fillStyle = 'rgba(255,255,255,.45)'
    for (let i = 0; i < w; i++) { let peak = 0; const a = Math.floor(from + i * per), stride = Math.max(1, Math.floor(per / 40)); for (let j = a; j < a + per && j < d.length; j += stride) peak = Math.max(peak, Math.abs(d[j])); const h = Math.max(1, Math.min(26, peak * 26 * clip.volume)); x.fillRect(i, 14 - h / 2, 1, h) }
  }, [buffer, w, clip.offset, clip.duration, clip.volume, alive])
  return <canvas key={alive} ref={ref} width={w} height={28} />
}
export const splitHint = `Split (S), duplicate (${keyName('D')})`
