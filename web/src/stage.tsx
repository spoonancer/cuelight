import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { MonitorDot, MousePointer2, PanelTop, Play, Type, Upload } from 'lucide-react'
import { boundsAt, renderAt, type Bounds } from '../../shared/render.ts'
import { cameraAt, isLive, poseAt } from '../../shared/motion.ts'
import type { Edit } from '../../shared/edits.ts'
import type { CameraMove, Layer, LayerOf, Project } from '../../shared/schema.ts'
import { safeZone } from '../../shared/check.ts'
import { performed, setAt, within, type Sample } from '../../shared/record.ts'
import { addLayer, edit, importFiles, notify, placeAsset, preview, select, setTool, useView } from './client.ts'
import { player, usePlaying, WebEnv } from './player.ts'
import { openRecorder } from './recorder.tsx'
import { useCanvasKey, useWindow } from './workspace.tsx'

const r = (n: number) => Math.round(n * 100) / 100

export function moved(l: Layer, dx: number, dy: number): Record<string, unknown> {
  const by = { x: dx, y: dy } as Record<string, number>
  return { x: r(l.x + dx), y: r(l.y + dy), animations: l.animations.map(a => a.prop in by ? { ...a, to: r(a.to + by[a.prop]) } : a),
    ...(l.type === 'cursor' ? { moves: l.moves.map(m => ({ ...m, x: r(m.x + dx), y: r(m.y + dy) })) } : {}) }
}

/** The project without its camera, which is how a camera move is set up: the whole desktop, with a frame on it. */
const plain = new WeakMap<Project, Project>()
const flat = (p: Project) => { let q = plain.get(p); if (!q) plain.set(p, q = { ...p, camera: [] }); return q }
/** The moment on show. The very end of the timeline shows the last frame rather than nothing. */
export const shownAt = (p: Project) => Math.min(player.time, p.settings.duration - 0.5 / p.settings.fps)
/** A layer as it is once it has arrived and nothing is shaking it. */
const settled = (l: Layer): Layer => ({ ...l, enter: { ...l.enter, preset: 'none' }, exit: { ...l.exit, preset: 'none' }, effects: [] })
let measure: ((p: Project, l: Layer) => Bounds) | null = null
/** The camera view that shows one window comfortably. */
export function framing(p: Project, l: Layer) {
  const b = measure?.(flat(p), settled(l)) ?? { x: l.x, y: l.y, w: 800, h: 500 }, { width: W, height: H } = p.settings
  return within(p, b.x, b.y, Math.min(3, Math.max(1.15, Math.min(W * 0.88 / b.w, H * 0.86 / b.h))))
}
const DO = { move: 'Drag it around the picture', size: 'Drag away from its middle to grow it, and back to shrink it', spin: 'Drag around its middle to turn it' }

export function Stage() {
  const view = useView()!, playing = usePlaying(), { project: p, selected, tool } = view, cam = !playing && !tool ? p.camera.find(m => m.id === selected) : undefined, shot = cam ? flat(p) : p, { width: W, height: H } = p.settings
  const holder = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), outline = useRef<HTMLDivElement>(null)
  const latest = useRef({ p: shot, selected }); latest.current = { p: shot, selected }
  const [live, setLive] = useState(false), hud = useRef<HTMLPreElement>(null), meter = useRef<[number, number][]>([]), z = safeZone(W, H)
  const env = useRef<WebEnv>(null), draw = useRef(() => {})
  const [box, setBox] = useState({ w: 0, h: 0 }), here = useWindow(), alive = useCanvasKey(canvas)

  useEffect(() => {
    const fit = () => { const b = holder.current!.getBoundingClientRect(), edge = here.document.fullscreenElement ? 0 : 24, k = Math.min((b.width - edge) / W, (b.height - edge) / H); setBox({ w: Math.max(10, W * k), h: Math.max(10, H * k) }) }
    const o = new (here as typeof window).ResizeObserver(fit); o.observe(holder.current!); fit()
    return () => o.disconnect()
  }, [W, H, here])
  // The fonts of a new window arrive a moment after it opens.
  useEffect(() => { void here.document.fonts.ready.then(() => draw.current()); const f = () => draw.current(); here.document.fonts.addEventListener('loadingdone', f); return () => here.document.fonts.removeEventListener('loadingdone', f) }, [here])

  useEffect(() => {
    let queued = 0
    const paint = () => {
      queued = 0
      const { p, selected } = latest.current, c = canvas.current!, ctx = c.getContext('2d')!, e = env.current!
      const began = performance.now(); e.project = p
      e.sync(player.time, player.playing, player.muted, player.volume, player.speed)
      const t = shownAt(p), k = c.width / p.settings.width
      renderAt(ctx, e, p, t, k)
      const l = p.layers.find(l => l.id === selected), el = outline.current!
      if (l && isLive(p, l, t) && !player.playing) {
        const b = boundsAt(ctx, e, p, l, t), s = c.clientWidth / p.settings.width
        el.style.display = 'block'; el.style.width = `${b.w * s}px`; el.style.height = `${b.h * s}px`
        el.style.transform = `translate(${(b.x - b.w / 2) * s}px,${(b.y - b.h / 2) * s}px) rotate(${b.rotation}deg)`
      } else el.style.display = 'none'
      if (hud.current) { const now = performance.now(), m = meter.current; m.push([now, now - began]); while (m.length > 1 && now - m[0][0] > 1000) m.shift(); hud.current.textContent = `${player.playing ? `${m.length} of ${p.settings.fps} frames a second` : 'Paused'}\n${(m.reduce((n, x) => n + x[1], 0) / m.length).toFixed(1)} ms to draw\n${c.width} × ${c.height}` }
    }
    draw.current = () => { if (!queued) queued = requestAnimationFrame(paint) }
    env.current ??= new WebEnv(latest.current.p, () => draw.current())
    measure = (p, l) => boundsAt(canvas.current!.getContext('2d')!, env.current!, p, l, Math.min(Math.max(player.time, l.start), l.start + l.duration))
    const off = player.on(() => draw.current())
    draw.current()
    return () => { off(); cancelAnimationFrame(queued) }
  }, [])
  useEffect(() => { draw.current() }, [shot, selected, box, alive, view.hud])
  // Opening a camera move shows the moment it is about.
  useEffect(() => { if (cam && (player.time < cam.at - 0.01 || player.time > (p.camera.find(c => c.at > cam.at)?.at ?? Infinity))) player.seek(cam.at + cam.duration) }, [cam?.id])

  const dpr = Math.min(2, here.devicePixelRatio || 1), k = Math.min(1, box.w * dpr / W)
  const at = (e: PointerEvent) => { const b = canvas.current!.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width * W, y: (e.clientY - b.top) / b.height * H } }
  const bounds = (l: Layer) => boundsAt(canvas.current!.getContext('2d')!, env.current!, shot, l, shownAt(p))
  const inside = (b: Bounds, x: number, y: number) => {
    const a = -b.rotation * Math.PI / 180, dx = x - b.x, dy = y - b.y
    return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= b.w / 2 + 6 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= b.h / 2 + 6
  }

  function track(e: PointerEvent, change: (dx: number, dy: number, lock: boolean) => Edit[], label: string, still?: () => void) {
    const from = at(e), el = e.currentTarget as HTMLElement
    let edits: Edit[] | null = null
    el.setPointerCapture(e.pointerId)
    const move = (m: globalThis.PointerEvent) => {
      const q = at(m as unknown as PointerEvent), dx = q.x - from.x, dy = q.y - from.y
      if (edits || Math.hypot(dx, dy) > 4) preview(edits = change(dx, dy, m.shiftKey))
    }
    const end = (m: globalThis.PointerEvent) => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end)
      if (edits && m.type === 'pointerup') void edit(edits, label); else if (edits) preview(null); else if (m.type === 'pointerup') still?.()
    }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end)
  }
  function down(e: PointerEvent) {
    if (e.button) return
    if (tool?.kind === 'perform') return perform(e, tool.id)
    player.pause()
    const { x, y } = at(e), here = shot.layers.filter(l => isLive(shot, l, shownAt(p))), hit = [...here].reverse().find(l => inside(bounds(l), x, y) && !(tool?.kind === 'aim' && (l.type === 'cursor' || l.id === tool.not)))
    if (tool?.kind === 'aim') {
      if (tool.window && !hit) return notify('Click one of the windows, or press Escape to cancel.')
      const c = cameraAt(p, shownAt(p))
      setTool(null)
      return tool.done({ x: r(c.x + (x - W / 2) / c.zoom), y: r(c.y + (y - H / 2) / c.zoom), layer: hit?.id ?? '', screen: { x: r(x), y: r(y) } })
    }
    if (cam) return track(e, (dx, dy) => [{ op: 'update_camera', id: cam.id, patch: within(p, cam.x + dx, cam.y + dy, cam.zoom) }], 'Move camera', () => { if (hit && hit.type !== 'cursor') void edit([{ op: 'update_camera', id: cam.id, patch: framing(p, hit) }], `Zoom to ${hit.name || hit.id}`) })
    select(hit?.id ?? null)
    if (!hit) return
    // The mouse of a screen recording keeps its places in the recording's own size.
    const on = hit.type === 'cursor' && hit.over && p.layers.find(l => l.id === hit.over!.id), pose = on && poseAt(p, on, shownAt(p))
    const zoom = (hit.space === 'screen' ? 1 : cameraAt(p, shownAt(p)).zoom) * (pose ? pose.w * pose.scaleX / (hit as LayerOf<'cursor'>).over!.w || 1 : 1)
    track(e, (dx, dy, lock) => { if (lock) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0 } return [{ op: 'update_layer', id: hit.id, patch: moved(hit, dx / zoom, dy / zoom) }] }, `Move ${hit.name || hit.id}`)
  }
  /** Plays the video while the person moves the layer, then keeps what they did. */
  function perform(e: PointerEvent, id: string) {
    const l = p.layers.find(l => l.id === id)
    if (!l || tool?.kind !== 'perform' || live) return
    if (!isLive(p, l, player.time)) return notify('Move the playhead to a moment where it is on screen, then try again.')
    const how = tool.how, el = e.currentTarget as HTMLElement, spot = (m: { clientX: number; clientY: number }) => at(m as PointerEvent)
    const world = (q: { x: number; y: number }) => { if (l.space === 'screen') return q; const c = cameraAt(p, player.time); return { x: c.x + (q.x - W / 2) / c.zoom, y: c.y + (q.y - H / 2) / c.zoom } }
    const middle = bounds(l), first = spot(e), hand = world(first), began = player.time, base = l.type === 'cursor' ? hand : { x: setAt(l, 'x', began), y: setAt(l, 'y', began) }, scale = setAt(l, 'scale', began), turn = setAt(l, 'rotation', began)
    const reach = Math.max(30, Math.hypot(first.x - middle.x, first.y - middle.y))
    let now = first, angle = Math.atan2(first.y - middle.y, first.x - middle.x), turned = 0
    const read = (): number[] => {
      if (how === 'move') { const w = world(now); return [base.x + w.x - hand.x, base.y + w.y - hand.y] }
      if (how === 'size') return [Math.max(0.02, scale * Math.hypot(now.x - middle.x, now.y - middle.y) / reach)]
      const a = Math.atan2(now.y - middle.y, now.x - middle.x); let d = a - angle
      if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2
      angle = a; turned += d * 180 / Math.PI; return [turn + turned]
    }
    const samples: Sample[] = [], end = Math.min(p.settings.duration, l.start + l.duration)
    const rest = l.animations.filter(a => !(how === 'move' ? ['x', 'y'] : how === 'size' ? ['scale'] : ['rotation']).includes(a.prop))
    const show = (v: number[]) => preview([{ op: 'update_layer', id, patch: { animations: rest, ...(how === 'move' ? { x: v[0], y: v[1] } : how === 'size' ? { scale: v[0] } : { rotation: v[0] }), ...(l.type === 'cursor' ? { moves: [], over: null } : {}) } }])
    // Showing a step makes the player announce itself again, which must not count as another step.
    let noting = false
    const note = () => { if (noting) return; noting = true; try { step() } finally { noting = false } }
    const step = () => { const v = read(), t = player.time; if (t > (samples.at(-1)?.[0] ?? -1)) samples.push([t, ...v]); else if (samples.length) samples[samples.length - 1] = [samples.at(-1)![0], ...v]; show(v); if (t >= end - 0.02 || !player.playing) finish(true) }
    const move = (m: globalThis.PointerEvent) => { now = spot(m) }
    const finish = (keep: boolean) => {
      off(); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', lost); here.removeEventListener('keydown', esc, true)
      player.pause(); setLive(false); setTool(null)
      if (!keep || samples.length < 3 || samples.at(-1)![0] - samples[0][0] < 0.15) { preview(null); player.seek(began); if (keep) notify('That was too short to keep. Hold the button down while you move it.'); return }
      let over = samples
      // The pointer of a screen recording keeps its places relative to that recording.
      const f = l.type === 'cursor' && l.over, on = f && p.layers.find(x => x.id === f.id)
      if (f && on) { const b = measure!(flat(p), on); over = samples.map(([t, x, y]) => [t, f.x + (x - b.x) * f.w / b.w, f.y + (y - b.y) * f.h / b.h]) }
      const label = { move: 'Record movement', size: 'Record resizing', spin: 'Record turning' }[how]
      void edit(performed(l, how, over), label).then(() => { notify('Motion saved. Playing it back.'); player.seek(began); player.play() })
    }
    const up = () => finish(true), lost = () => finish(false), esc = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.stopPropagation(); finish(false) } }
    el.setPointerCapture(e.pointerId)
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', lost); here.addEventListener('keydown', esc, true)
    setLive(true); player.play(); player.steady = true
    const off = player.on(note)
  }
  function zoomFrame(e: PointerEvent, c: CameraMove) {
    e.stopPropagation()
    const from = at(e), start = Math.max(20, Math.hypot(from.x - c.x, from.y - c.y))
    track(e, (dx, dy) => [{ op: 'update_camera', id: c.id, patch: within(p, c.x, c.y, Math.min(20, Math.max(1, c.zoom * start / Math.max(8, Math.hypot(from.x + dx - c.x, from.y + dy - c.y))))) }], 'Zoom camera')
  }
  function resize(e: PointerEvent) {
    e.stopPropagation()
    const l = p.layers.find(l => l.id === selected)
    if (!l) return
    const b = bounds(l), from = at(e), start = Math.max(20, Math.hypot(from.x - b.x, from.y - b.y))
    const zoom = (l.space === 'screen' ? 1 : cameraAt(p, shownAt(p)).zoom) * (l.scale || 1), a = b.rotation * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a)
    track(e, (dx, dy, lock) => {
      if ('w' in l) { // dragging a corner keeps the opposite one still, even on something that has been turned
        ;[dx, dy] = [dx * cos + dy * sin, dy * cos - dx * sin]
        const fixed = lock || l.type === 'image', w = Math.max(40, fixed ? l.w * Math.max(1 + dx / zoom / l.w, 1 + dy / zoom / l.h) : l.w + dx / zoom), h = Math.max(10, fixed ? l.h * w / l.w : l.h + dy / zoom)
        const s = l.scale || 1, mx = (w - l.w) * s / 2, my = (h - l.h) * s / 2
        return [{ op: 'update_layer', id: l.id, patch: { w: r(w), h: r(h), ...moved(l, mx * cos - my * sin, mx * sin + my * cos) } }]
      }
      const f = Math.max(0.05, Math.hypot(from.x + dx - b.x, from.y + dy - b.y) / start)
      return [{ op: 'update_layer', id: l.id, patch: { ...('size' in l ? { size: r(Math.max(8, l.size * f)) } : { scale: r(Math.max(0.02, (l as Layer).scale * f)) }), ...(l.type === 'text' ? { maxWidth: r(l.maxWidth * f) } : {}) } }]
    }, `Resize ${l.name || l.id}`)
  }
  const empty = !p.layers.length && !p.audio.length
  const s = box.w / W, target = tool?.kind === 'perform' ? p.layers.find(l => l.id === tool.id) : null
  return <div className="stage" ref={holder}>
    {(cam || tool) && <div className={live ? 'tip live' : 'tip'} role="status">
      {cam ? <><span>Drag or resize the frame, or click a window to zoom to it.</span><button onClick={() => { player.seek(Math.max(0, cam.at - 0.4)); player.play() }}><Play />Play</button><button onClick={() => select(null)}>Done</button></>
        : tool!.kind === 'aim' ? <><span>{tool!.say}</span><button onClick={() => setTool(null)}>Cancel</button></>
          : live ? <span>Recording. Let go when you're done.</span> : <><span>{tool!.how === 'move' && target?.type === 'cursor' ? 'Press where the mouse should start, then move it' : DO[tool!.how]}. The video plays while you hold the button down.</span><button onClick={() => setTool(null)}>Cancel</button></>}
    </div>}
    <div data-stage className={`screen ${tool ? 'aiming' : ''}`} style={{ width: box.w, height: box.h }} onPointerDown={down}>
      <canvas key={alive} ref={canvas} width={Math.max(2, Math.round(W * k))} height={Math.max(2, Math.round(H * k))} aria-label="Video preview" />
      <div className="outline" ref={outline} hidden={!!cam || live}><i title="Drag to resize. Hold Shift to keep its shape." onPointerDown={resize} /></div>
      {cam && <div className="frame" style={{ width: box.w / cam.zoom, height: box.h / cam.zoom, left: (cam.x - W / 2 / cam.zoom) * s, top: (cam.y - H / 2 / cam.zoom) * s }}>{['nw', 'ne', 'sw', 'se'].map(c => <i key={c} className={c} onPointerDown={e => zoomFrame(e, cam)} />)}</div>}
      {view.safe && !live && <div className="safe" aria-hidden="true" style={{ left: `${z.left * 100}%`, top: `${z.top * 100}%`, right: `${z.right * 100}%`, bottom: `${z.bottom * 100}%` }} />}
      {view.hud && <pre className="hud" ref={hud} aria-hidden="true" />}
      {empty && <div className="empty" onPointerDown={e => e.stopPropagation()}>
        <h2>Put something on the desktop</h2>
        <p>Add a window, drop in a video or picture, record your screen, or ask your AI assistant to build the first scene.</p>
        <div>
          <button onClick={() => addLayer(STARTERS.terminal, player.time)}><PanelTop />Terminal</button>
          <button onClick={() => addLayer(STARTERS.text, player.time)}><Type />Text</button>
          <button onClick={() => addLayer(STARTERS.cursor, player.time)}><MousePointer2 />Mouse</button>
          <button onClick={openRecorder}><MonitorDot />Record screen</button>
          <label className="button"><Upload />Import files<input type="file" multiple hidden accept="image/*,audio/*,video/*,.mkv,.glb,.cube" onChange={async e => { for (const a of await importFiles([...e.target.files ?? []])) await placeAsset(a, player.time) }} /></label>
        </div>
      </div>}
    </div>
  </div>
}

export const STARTERS: Record<string, Record<string, unknown>> = {
  text: { type: 'text', text: 'Your text', reveal: 'words', exit: { preset: 'fade' }, shadow: true },
  terminal: { type: 'terminal', duration: 6, enter: { preset: 'pop' }, lines: [{ kind: 'command', text: 'npm run build', delay: 0.6 }, { kind: 'dim', text: 'Building for production', delay: 0.3 }, { kind: 'success', text: 'Done in 1.2s', delay: 0.9 }] },
  browser: { type: 'browser', duration: 6, enter: { preset: 'pop' }, tab: 'Example', blocks: [{ kind: 'heading', text: 'A headline worth reading' }, { kind: 'text', text: 'Write the page here. Add pictures, buttons and dividers, then animate the scroll.' }, { kind: 'button', text: 'Get started' }] },
  chat: { type: 'chat', duration: 7, enter: { preset: 'pop' }, messages: [{ from: 'them', text: 'Did you see this?', typing: 1 }, { from: 'me', text: 'See what?', delay: 0.9 }] },
  code: { type: 'code', duration: 6, enter: { preset: 'pop' }, typingSpeed: 40, code: 'export function greet(name: string) {\n  return `Hello, ${name}`\n}' },
  notification: { type: 'notification', duration: 3.5, x: 1600, y: 130, enter: { preset: 'slide-left' }, exit: { preset: 'slide-right' }, body: 'Something just happened.' },
  shape: { type: 'shape', duration: 3, w: 460, h: 200, exit: { preset: 'fade', duration: 0.3 } },
  adjust: { type: 'adjust', name: 'Adjustment', duration: 5, w: 600, h: 400, blur: 24, feather: 20 },
  stage: { type: 'stage', name: '3D scene', duration: 8, w: 0, h: 0, items: [{ id: 'box', kind: 'box', size: 1.4, color: '$primary', spin: 30 }] },
  cursor: { type: 'cursor', name: 'Mouse', duration: 8, x: 1500, y: 860, moves: [{ at: 0.5, x: 960, y: 540, action: 'click' }] },
}
