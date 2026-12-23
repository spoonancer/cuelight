import { useEffect, useRef, useState } from 'react'
import { AppWindow, Camera, ChevronDown, ChevronUp, Circle, Copy, Eye, EyeOff, Hand, Maximize, MousePointerClick, Move, Play, Plus, RotateCw, Scaling, SquareX, Sun, Trash2, Link2, Unlink, Volume2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { ANIMATABLE, EASES, EFFECTS, FONTS, MOTIONS, REVEALS, type CameraMove, type Layer, type LayerOf, type Project } from '../../shared/schema.ts'
import type { Edit } from '../../shared/edits.ts'
import { QUALITIES } from '../../shared/settings.ts'
import { cameraAt, isLive } from '../../shared/motion.ts'
import { meets } from '../../shared/tracks.ts'
import { setAt, type Perform } from '../../shared/record.ts'
import { framing } from './stage.tsx'
import { duplicatePicked, edit, notify, removals, removePicked, select, setTool, useView } from './client.ts'
import { player } from './player.ts'
import { CaptionLines, CAPTION_STYLES } from './local.tsx'

type Opt = { v: string | number; label: string }
type Field = { key: string; label: string; kind: 'num' | 'text' | 'area' | 'color' | 'pick' | 'check' | 'range'; options?: Opt[]; step?: number; min?: number; max?: number; wide?: boolean; slide?: [number, number] }
type Row = Record<string, unknown>
const nice = (s: string) => ({ inOut: 'Smooth', in: 'Speed up', out: 'Slow down', linear: 'Steady', w: 'Width', h: 'Height', x: 'Left–right', y: 'Up–down' } as Record<string, string>)[s] ?? (s[0].toUpperCase() + s.slice(1)).replace('-', ' ')
const opts = (a: readonly (string | number)[]): Opt[] => a.map(v => ({ v, label: nice(String(v)) }))
const n = (key: string, label: string, step = 1, min?: number, max?: number): Field => ({ key, label, kind: 'num', step, min, max })
const slide = (key: string, label: string, lo: number, hi: number, step: number, min = lo, max = hi): Field => ({ key, label, kind: 'num', step, min, max, wide: true, slide: [lo, hi] })
const t = (key: string, label: string): Field => ({ key, label, kind: 'text', wide: true })
const area = (key: string, label: string): Field => ({ key, label, kind: 'area', wide: true })
const c = (key: string, label: string): Field => ({ key, label, kind: 'color' })
const pick = (key: string, label: string, a: readonly (string | number)[] | Opt[]): Field => ({ key, label, kind: 'pick', options: typeof a[0] === 'object' ? a as Opt[] : opts(a as string[]) })
const check = (key: string, label: string): Field => ({ key, label, kind: 'check' })
const THEME = pick('theme', 'Theme', ['light', 'dark'])

/** Choosing something else on the picture takes the panel away before a box can say it was left, so what was typed is kept here. */
function useKeep(save: () => void) {
  const last = useRef(save); last.current = save
  useEffect(() => () => last.current(), [])
}
function Num({ value, set, f }: { value: number; set: (v: number) => void; f: Field }) {
  const shown = String(Math.round(value * 1000) / 1000), [s, setS] = useState(shown)
  useEffect(() => setS(shown), [shown])
  const save = () => { const v = Number(s); if (s.trim() === '' || !Number.isFinite(v)) return setS(shown); const k = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, v)); setS(String(k)); if (String(k) !== shown) set(k) }
  useKeep(save)
  return <input inputMode="decimal" value={s} onChange={e => setS(e.target.value)} onBlur={save} onKeyDown={e => {
    if (e.key === 'Enter') save()
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); set(Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, Math.round((value + (e.key === 'ArrowUp' ? 1 : -1) * (f.step ?? 1) * (e.shiftKey ? 10 : 1)) * 1000) / 1000))) }
  }} />
}
/** A slider for things that are easier to feel than to type. The box beside it still takes an exact number. */
function Slide({ value, set, f }: { value: number; set: (v: number) => void; f: Field }) {
  const [v, setV] = useState(value), [lo, hi] = f.slide!
  useEffect(() => setV(value), [value])
  const save = () => { if (v !== value) set(v) }
  return <span className="slide"><input type="range" aria-label={f.label} min={lo} max={hi} step={f.step ?? 0.01} value={Math.min(hi, Math.max(lo, v))} onChange={e => setV(+e.target.value)} onPointerUp={save} onKeyUp={save} onBlur={save} /><Num value={v} set={set} f={f} /></span>
}
function Text({ value, set, area }: { value: string; set: (v: string) => void; area?: boolean }) {
  const [s, setS] = useState(value)
  useEffect(() => setS(value), [value])
  const save = () => { if (s !== value) set(s) }
  useKeep(save)
  return area ? <textarea rows={Math.min(12, Math.max(2, s.split('\n').length))} value={s} onChange={e => setS(e.target.value)} onBlur={save} />
    : <input value={s} onChange={e => setS(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') save() }} />
}
function Color({ value, set }: { value: string; set: (v: string) => void }) {
  const hex = /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7) : '#ffffff', [s, setS] = useState(hex)
  useEffect(() => setS(hex), [hex])
  const save = () => { if (s !== hex) set(s) }
  useKeep(save)
  return <span className="color"><input type="color" value={s} aria-label="Color" onChange={e => setS(e.target.value)} onBlur={save} /><Text value={value} set={set} /></span>
}
function Control({ f, row, set }: { f: Field; row: Row; set: (patch: Row) => void }) {
  const v = row[f.key], put = (x: unknown) => set({ [f.key]: x })
  if (f.kind === 'check') return <label className="check"><input type="checkbox" checked={!!v} onChange={e => put(e.target.checked)} />{f.label}</label>
  return <label className={f.wide ? 'field wide' : 'field'}><span>{f.label}</span>
    {f.kind === 'num' && f.slide ? <Slide value={Number(v)} set={put} f={f} /> : f.kind === 'num' ? <Num value={Number(v)} set={put} f={f} /> : f.kind === 'color' ? <Color value={String(v ?? '#000000')} set={put} />
      : f.kind === 'pick' ? <select value={String(v)} onChange={e => put(f.options!.find(o => String(o.v) === e.target.value)!.v)}>{f.options!.map(o => <option key={o.v} value={String(o.v)}>{o.label}</option>)}</select>
        : <Text value={String(v ?? '')} set={put} area={f.kind === 'area'} />}
  </label>
}
const Fields = ({ list, row, set }: { list: Field[]; row: Row; set: (p: Row) => void }) => <div className="fields">{list.map(f => <Control key={f.key} f={f} row={row} set={set} />)}</div>

function List({ title, rows, fields, blank, set, add, open }: { title: string; open?: boolean; rows: Row[]; fields: Field[] | ((r: Row) => Field[]); blank: () => Row; set: (rows: Row[]) => void; add: string }) {
  return <details className="group" open={open ?? (rows.length > 0 || undefined)}><summary>{title}<small>{rows.length || ''}</small></summary>
    {rows.map((r, i) => <div className="item" key={i}>
      <Fields list={typeof fields === 'function' ? fields(r) : fields} row={r} set={p => set(rows.map((x, j) => j === i ? { ...x, ...p } : x))} />
      <div className="itemtools">
        <button className="icon" aria-label="Move up" disabled={!i} onClick={() => set(rows.map((x, j) => j === i - 1 ? rows[i] : j === i ? rows[i - 1] : x))}><ChevronUp /></button>
        <button className="icon" aria-label="Move down" disabled={i === rows.length - 1} onClick={() => set(rows.map((x, j) => j === i + 1 ? rows[i] : j === i ? rows[i + 1] : x))}><ChevronDown /></button>
        <button className="icon" aria-label="Remove" onClick={() => set(rows.filter((_, j) => j !== i))}><X /></button>
      </div></div>)}
    <button className="add" onClick={() => set([...rows, blank()])}><Plus />{add}</button>
  </details>
}

function own(l: Layer, p: Project): Field[] {
  const files = (kind: string) => [{ v: '', label: 'Choose a file' }, ...p.assets.filter(a => a.kind === kind).map(a => ({ v: a.id, label: a.name }))]
  switch (l.type) {
    case 'text': return [area('text', 'Text'), pick('font', 'Font', FONTS), pick('weight', 'Weight', [{ v: 400, label: 'Regular' }, { v: 600, label: 'Semibold' }, { v: 800, label: 'Heavy' }]), n('size', 'Size', 2, 4, 1000), c('color', 'Color'), pick('align', 'Align', ['left', 'center', 'right']), n('maxWidth', 'Wrap at', 10, 0), pick('reveal', 'Reveal', REVEALS), n('revealSpeed', 'Reveal speed', 1, 0, 500), c('background', 'Box color'), n('padding', 'Box padding', 2, 0, 500), n('letterSpacing', 'Letter spacing', 1, -50, 100), n('lineHeight', 'Line height', 0.05, 0.5, 3), check('shadow', 'Shadow')]
    case 'image': return [pick('assetId', 'Picture', files('image')), pick('fit', 'Fit', ['contain', 'cover']), n('radius', 'Corners', 2, 0, 1000), check('shadow', 'Shadow')]
    case 'video': return [pick('assetId', 'Video', files('video')), t('title', 'Title'), pick('look', 'Look', ['window', 'plain', 'webcam']), pick('fit', 'Fit', ['cover', 'contain']), n('speed', 'Speed', 0.1, 0.1, 10), slide('volume', 'Volume', 0, 1.5, 0.05, 0, 4), n('trim', 'Skip first (s)', 0.1, 0)]
    case 'terminal': return [t('title', 'Title'), t('prompt', 'Prompt'), n('typingSpeed', 'Typing speed', 1, 1, 500), n('fontSize', 'Text size', 1, 6, 200), THEME]
    case 'browser': return [t('url', 'Address'), t('tab', 'Title'), n('fontSize', 'Text size', 1, 6, 200), n('scroll', 'Scroll', 20), THEME, check('typeUrl', 'Type the address first')]
    case 'chat': return [t('contact', 'Contact'), c('accent', 'Accent'), n('fontSize', 'Text size', 1, 6, 200), THEME]
    case 'code': return [t('filename', 'File name'), area('code', 'Code'), n('typingSpeed', 'Typing speed', 5, 0, 1000), n('fontSize', 'Text size', 1, 6, 200), n('scroll', 'Scroll', 20), THEME, check('diff', 'Color + and − lines')]
    case 'notification': return [t('app', 'App'), t('title', 'Title'), area('body', 'Message'), t('icon', 'Icon letters'), c('iconColor', 'Icon color'), n('fontSize', 'Text size', 1, 6, 200), THEME]
    case 'shape': return [pick('shape', 'Shape', [{ v: 'rect', label: 'Rectangle' }, { v: 'ellipse', label: 'Ellipse' }, { v: 'line', label: 'Line' }, { v: 'arrow', label: 'Arrow' }]), c('fill', 'Fill'), c('stroke', 'Outline'), n('strokeWidth', 'Outline width', 1, 0, 200), n('radius', 'Corners', 2, 0, 1000), n('draw', 'Draw-on time', 0.1, 0, 30)]
    case 'captions': return [pick('look', 'Word being said', CAPTION_STYLES), pick('font', 'Font', FONTS), pick('weight', 'Weight', [{ v: 400, label: 'Regular' }, { v: 600, label: 'Semibold' }, { v: 800, label: 'Heavy' }]), n('size', 'Size', 2, 8, 600), c('color', 'Color'), c('activeColor', 'Highlight'), n('perCaption', 'Letters at once', 2, 1, 120), n('maxWidth', 'Wrap at', 10, 50), n('outline', 'Outline', 1, 0, 60), c('background', 'Box color'), check('uppercase', 'All capitals')]
    case 'cursor': return [pick('style', 'Pointer', ['arrow', 'hand']), n('size', 'Size', 2, 8, 400)]
  }
}
const now = (l: Layer) => Math.max(0, r2(player.time - l.start + l.trim))
const r2 = (v: number) => Math.round(v * 100) / 100
/** The settings most people want. The rest wait under "More options". */
const MAIN: Record<Layer['type'], string[]> = { text: ['text', 'font', 'size', 'color', 'align', 'reveal'], image: ['assetId', 'radius', 'shadow'], video: ['assetId', 'volume', 'speed'], terminal: ['title', 'fontSize', 'theme'], browser: ['url', 'tab', 'theme'], chat: ['contact', 'theme'], code: ['filename', 'code', 'theme'], notification: ['app', 'title', 'body'], shape: ['shape', 'fill', 'stroke'], cursor: ['style', 'size'], captions: ['look', 'size', 'color', 'activeColor', 'perCaption'] }

const PERFORM: [Perform, string, typeof Move][] = [['move', 'Moving it', Move], ['size', 'Resizing it', Scaling], ['spin', 'Turning it', RotateCw]]
/** One press makes a common animation, starting at the playhead. */
function Quick({ l, set }: { l: Layer; set: (patch: Row) => void }) {
  const at = now(l), scale = setAt(l, 'scale', player.time), shown = l.animations.filter(a => a.prop === 'opacity' && a.at <= at).at(-1)?.to ?? l.opacity
  const add = (...a: Row[]) => {
    if (player.time < l.start || player.time >= l.start + l.duration) return notify('Move the playhead to a moment where it is on screen first.')
    set({ animations: [...l.animations, ...a.map(x => ({ at, duration: 0.6, ease: 'inOut', ...x }))] }); player.seek(Math.min(l.start + l.duration - 0.02, player.time + 0.6))
  }
  const go = () => setTool({ kind: 'aim', window: false, say: 'Click where it should move to.', done: q => { const to = l.space === 'screen' ? q.screen : q; add({ prop: 'x', to: to.x }, { prop: 'y', to: to.y }) } })
  return <details className="group" open><summary>Animate from the playhead</summary>
    <div className="chips"><button onClick={go}><Move />Move to</button><button onClick={() => add({ prop: 'scale', to: r2(scale * 1.25) })}><ZoomIn />Grow</button><button onClick={() => add({ prop: 'scale', to: r2(scale / 1.25) })}><ZoomOut />Shrink</button>
      <button onClick={() => add({ prop: 'rotation', to: r2(setAt(l, 'rotation', player.time) + 90) })}><RotateCw />Turn</button><button onClick={() => add({ prop: 'opacity', to: shown > 0.05 ? 0 : 1 })}><Sun />{shown > 0.05 ? 'Fade out' : 'Fade in'}</button></div>
    <p className="hint">Or act it out, and Cuelight records what you do:</p>
    <div className="chips rec">{PERFORM.map(([how, name, Icon]) => <button key={how} onClick={() => setTool({ kind: 'perform', id: l.id, how })}><Icon />{name}</button>)}</div>
  </details>
}
/** Tells the mouse what to do by pointing at it, one job after another. */
function MouseJobs({ l, set }: { l: LayerOf<'cursor'>; set: (patch: Row) => void }) {
  const others = useView()!.project.layers.filter(x => x.type !== 'cursor').length
  const add = (job: Row) => {
    // Each job starts at the playhead, which then waits just after it for the next one.
    const at = Math.max(now(l), job.action === 'drag' ? 0.6 : 0), duration = job.action === 'drag' ? 1 : 0.7, end = l.start - l.trim + at + duration + 0.3
    set({ moves: [...l.moves, { at, duration, target: '', x: 0, y: 0, ...job }].sort((a, b) => a.at - b.at), ...(end > l.start + l.duration ? { duration: r2(end - l.start) } : {}) }); player.seek(end)
  }
  const spot = (say: string, action: string) => setTool({ kind: 'aim', window: false, say, done: q => add({ action, x: q.x, y: q.y }) })
  const drag = () => setTool({ kind: 'aim', window: true, say: 'Click the window to drag.', done: w => setTool({ kind: 'aim', window: false, say: 'Now click where its middle should end up.', done: q => add({ action: 'drag', target: w.layer, x: q.x, y: q.y }) }) })
  return <details className="group" open><summary>Tell the mouse what to do</summary>
    <div className="chips"><button onClick={() => spot('Click where the mouse should click.', 'click')}><MousePointerClick />Click on</button><button onClick={() => spot('Click where the mouse should go.', 'move')}><Move />Move to</button>
      <button disabled={!others} onClick={drag}><Hand />Drag a window</button><button disabled={!others} onClick={() => setTool({ kind: 'aim', window: true, say: 'Click the window to close.', done: w => add({ action: 'close', target: w.layer }) })}><SquareX />Close a window</button></div>
    <p className="hint">Each one starts at the playhead, which then moves on for the next.</p>
    <div className="chips rec"><button onClick={() => setTool({ kind: 'perform', id: l.id, how: 'move' })}><Circle />Record my own movement</button></div>
  </details>
}
/** Common places to put something, so nobody has to work out coordinates. */
function Places({ l, p, set }: { l: Layer; p: Project; set: (patch: Row) => void }) {
  const { width: W, height: H } = p.settings, sized = 'w' in l
  const put = (x: number, y: number, w?: number, h?: number) => { if (!sized || !w || !h) return set({ x: r2(x), y: r2(y) }); const k = l.type === 'image' || l.type === 'video' ? Math.min(w / l.w, h / l.h) : 0; set({ x: r2(x), y: r2(y), scale: 1, w: Math.round(k ? l.w * k : w), h: Math.round(k ? l.h * k : h) }) }
  return <div className="chips"><button onClick={() => put(W / 2, H / 2)}>Center</button>{sized && <><button onClick={() => put(W * 0.26, H / 2, W * 0.45, H * 0.82)}>Left half</button><button onClick={() => put(W * 0.74, H / 2, W * 0.45, H * 0.82)}>Right half</button><button onClick={() => put(W / 2, H / 2, W, H)}><Maximize />Fill</button></>}</div>
}

function LayerPanel({ l, p }: { l: Layer; p: Project }) {
  const set = (patch: Row) => void edit([{ op: 'update_layer', id: l.id, patch }], `Change ${l.name || l.id}`)
  // Forward and backward go past the next layer it actually overlaps. Anything else would change nothing you can see.
  const i = p.layers.indexOf(l), up = p.layers.find((x, j) => j > i && meets(x, l)), down = p.layers.findLast((x, j) => j < i && meets(x, l)), pass = (x: Layer) => void edit([{ op: 'update_layer', id: l.id, patch: { track: x.track } }], 'Change stacking'), row = l as unknown as Row
  const windows = [{ v: '', label: 'Nothing' }, ...p.layers.filter(x => x.type !== 'cursor').map(x => ({ v: x.id, label: x.name || x.id }))], apart = p.audio.some(c => c.link === l.id), fields = own(l, p).filter(f => !apart || (f.key !== 'volume' && f.key !== 'speed')), main = MAIN[l.type], more = fields.filter(f => !main.includes(f.key))
  // Times inside a layer are kept from its own start, but shown as the time on the timeline, like everything else.
  const shift = l.start - l.trim, clocked = <T extends { at: number }>(rows: T[]) => rows.map(x => ({ ...x, at: r2(x.at + shift) })) as unknown as Row[], stored = (rows: Row[]) => rows.map(x => ({ ...x, at: Math.max(0, Math.round((Number(x.at) - shift) * 1000) / 1000) })), here = () => r2(Math.max(shift, player.time))
  const show = (from: number, to: number) => { player.seek(Math.max(0, from)); player.play(); const off = player.on(() => { if (player.time >= to || !player.playing) { off(); player.pause() } }) }
  return <>
    <header><Text value={l.name || l.id} set={name => set({ name })} />
      <button className="icon" aria-label="Bring forward" title="Bring forward" disabled={!up} onClick={() => pass(up!)}><ChevronUp /></button>
      <button className="icon" aria-label="Send backward" title="Send backward" disabled={!down} onClick={() => pass(down!)}><ChevronDown /></button>
      <button className="icon" aria-label={l.hidden ? 'Show' : 'Hide'} title={l.hidden ? 'Show' : 'Hide'} onClick={() => set({ hidden: !l.hidden })}>{l.hidden ? <EyeOff /> : <Eye />}</button>
      <button className="icon" aria-label="Duplicate" title="Duplicate" onClick={() => edit([{ op: 'duplicate_layer', id: l.id }], 'Duplicate')}><Copy /></button>
      <button className="icon" aria-label="Delete" title="Delete" onClick={() => { select(null); void edit(removals(p, [l.id]), `Delete ${l.name || l.id}`) }}><Trash2 /></button></header>
    <Fields list={fields.filter(f => main.includes(f.key))} row={row} set={set} />
    {l.type === 'video' && p.assets.find(a => a.id === l.assetId)?.hasAudio && (p.audio.some(c => c.link === l.id) ? <button className="wide" onClick={() => edit([{ op: 'attach_audio', id: l.id }], 'Put sound back')}><Link2 />Put its sound back</button>
      : <button className="wide" disabled={l.speed !== 1} title={l.speed !== 1 ? 'Set the speed to 1 first' : 'Trim or change the sound separately from the picture'} onClick={() => edit([{ op: 'detach_audio', id: l.id }], 'Separate sound')}><Volume2 />Separate its sound</button>)}
    {l.type === 'terminal' && <List title="Lines" add="Add a line" rows={l.lines} set={lines => set({ lines })} blank={() => ({ kind: 'output', text: 'Output', delay: 0.3 })} fields={[t('text', 'Text'), pick('kind', 'Kind', ['command', 'output', 'success', 'error', 'dim']), n('delay', 'Pause before', 0.1, 0)]} />}
    {l.type === 'chat' && <List title="Messages" add="Add a message" rows={l.messages} set={messages => set({ messages })} blank={() => ({ from: l.messages.at(-1)?.from === 'them' ? 'me' : 'them', text: 'New message', delay: 0.6, typing: 0.8 })} fields={[t('text', 'Message'), pick('from', 'From', [{ v: 'them', label: 'Them' }, { v: 'me', label: 'Me' }]), n('delay', 'Pause before', 0.1, 0), n('typing', 'Typing dots', 0.1, 0)]} />}
    {l.type === 'browser' && <List title="Page" add="Add to the page" rows={l.blocks} set={blocks => set({ blocks })} blank={() => ({ kind: 'text', text: 'A paragraph.', assetId: '', height: 0 })}
      fields={r => [pick('kind', 'Kind', ['heading', 'text', 'image', 'button', 'divider', 'space']), ...(['heading', 'text', 'button'].includes(String(r.kind)) ? [t('text', 'Text')] : r.kind === 'image' ? [pick('assetId', 'Picture', [{ v: '', label: 'Choose a file' }, ...p.assets.filter(a => a.kind === 'image').map(a => ({ v: a.id, label: a.name }))]), n('height', 'Height', 10, 0)] : r.kind === 'space' ? [n('height', 'Height', 10, 0)] : [])]} />}
    {l.type === 'captions' && <CaptionLines l={l} />}
    {l.type === 'cursor' ? <MouseJobs l={l} set={set} /> : <Quick l={l} set={set} />}
    {l.type === 'cursor' && <List title="Mouse jobs" add="Add a job at the playhead" open={l.moves.length < 25} rows={clocked(l.moves)} set={moves => set({ moves: stored(moves) })} blank={() => ({ at: here(), duration: 0.7, x: p.settings.width / 2, y: p.settings.height / 2, action: 'move', target: '' })}
      fields={r => [{ ...pick('action', 'Job', [{ v: 'move', label: 'Move to' }, { v: 'click', label: 'Click' }, ...(windows.length > 1 ? [{ v: 'drag', label: 'Drag window' }, { v: 'close', label: 'Close window' }] : [])]) }, pick('target', 'Window', r.action === 'drag' || r.action === 'close' ? windows.slice(1) : windows), n('at', 'Starts at', 0.1, 0), n('duration', 'Takes', 0.1, 0), ...(r.action === 'close' || (r.action === 'click' && r.target) ? [] : [n('x', 'To x', 10), n('y', 'To y', 10)])]} />}
    {l.type !== 'cursor' && <details className="group" open><summary>Arriving and leaving</summary>
      {(['enter', 'exit'] as const).map(k => <div className="travel" key={k}><Control f={pick('preset', k === 'enter' ? 'Arrives' : 'Leaves', MOTIONS)} row={l[k]} set={x => set({ [k]: { ...l[k], ...x } })} /><Control f={n('duration', 'Takes', 0.1, 0.01, 10)} row={l[k]} set={x => set({ [k]: { ...l[k], ...x } })} />
        <button className="icon" aria-label={k === 'enter' ? 'Watch it arrive' : 'Watch it leave'} title={k === 'enter' ? 'Watch it arrive' : 'Watch it leave'} onClick={() => k === 'enter' ? show(l.start - 0.2, l.start + l.enter.duration + 0.4) : show(l.start + l.duration - l.exit.duration - 0.3, l.start + l.duration + 0.2)}><Play /></button></div>)}</details>}
    {l.type !== 'cursor' && <details className="group" open><summary>Place and time</summary><Places l={l} p={p} set={set} />
      <Fields row={row} set={set} list={[n('start', 'Starts at', 0.1, 0), n('duration', 'Lasts', 0.1, 0.05), slide('opacity', 'Opacity', 0, 1, 0.05), slide('scale', 'Scale', 0.1, 3, 0.05, 0, 50)]} /></details>}
    <details className="group"><summary>More options</summary>
      <Fields list={[...more, ...(l.type === 'cursor' ? [n('start', 'Starts at', 0.1, 0), n('duration', 'Lasts', 0.1, 0.05)] : []), n('x', 'Center x', 10), n('y', 'Center y', 10), ...('w' in l ? [n('w', 'Width', 10, 1), n('h', 'Height', 10, 1)] : []), n('rotation', 'Rotation', 1), pick('space', 'Camera', [{ v: 'world', label: 'Moves with it' }, { v: 'screen', label: 'Ignores it' }])]} row={row} set={set} /></details>
    <List title="Animations" add="Add an animation at the playhead" open={!!l.animations.length && l.animations.length < 13} rows={clocked(l.animations)} set={animations => set({ animations: stored(animations) })} blank={() => ({ prop: 'scale', at: here(), duration: 0.6, to: 1.2, ease: 'inOut' })} fields={[pick('prop', 'Changes', ANIMATABLE), n('to', 'To', 0.1), n('at', 'Starts at', 0.1, 0), n('duration', 'Takes', 0.1, 0), pick('ease', 'Feel', EASES)]} />
    <List title="Effects" add="Add an effect at the playhead" rows={clocked(l.effects)} set={effects => set({ effects: stored(effects) })} blank={() => ({ preset: 'pulse', at: here(), duration: 0.5, strength: 1 })} fields={[pick('preset', 'Effect', EFFECTS), slide('strength', 'Strength', 0, 3, 0.1, 0, 5), n('at', 'Starts at', 0.1, 0), n('duration', 'Takes', 0.1, 0.01, 30)]} />
  </>
}

const SPEEDS = [{ v: 0, label: 'Cut' }, { v: 0.5, label: 'Fast' }, { v: 0.9, label: 'Normal' }, { v: 1.8, label: 'Slow' }]
/** A camera move is set up on the picture itself. This panel holds the shortcuts and the fine print. */
function CameraPanel({ m, p }: { m: CameraMove; p: Project }) {
  const { width: W, height: H } = p.settings, [hold, setHold] = useState(2), set = (patch: Row, label = 'Change camera move') => void edit([{ op: 'update_camera', id: m.id, patch }], label)
  const end = m.at + m.duration, there = p.layers.filter(l => l.type !== 'cursor' && l.space !== 'screen' && (isLive(p, l, m.at) || isLive(p, l, end))), next = p.camera.find(c => c.at > m.at), whole = m.zoom <= 1.01
  const back = () => { const id = `camera-${Math.random().toString(36).slice(2, 7)}`; void edit([{ op: 'add_camera', move: { id, at: r2(end + hold), duration: m.duration || 0.9, x: W / 2, y: H / 2, zoom: 1 } }], 'Zoom back out').then(() => notify(`The camera zooms back out at ${(end + hold).toFixed(1)} seconds.`)) }
  return <>
    <header><h2>Camera move</h2><button className="icon" aria-label="Delete" title="Delete" onClick={() => { select(null); void edit([{ op: 'remove_camera', id: m.id }], 'Delete camera move') }}><Trash2 /></button></header>
    <p className="hint first">Drag the frame on the picture, or choose what to look at.</p>
    <div className="chips tall"><button aria-pressed={whole} onClick={() => set({ x: W / 2, y: H / 2, zoom: 1 }, 'Show the whole desktop')}><Maximize />Whole desktop</button>{there.map(l => <button key={l.id} title={`Zoom to ${l.name || l.id}`} onClick={() => set(framing(p, l), `Zoom to ${l.name || l.id}`)}><AppWindow /><span>{l.name || nice(l.type)}</span></button>)}</div>
    <Fields row={m} set={set} list={[slide('zoom', 'Zoom', 1, 4, 0.05, 0.1, 20)]} />
    <div className="seg" role="radiogroup" aria-label="Speed">{SPEEDS.map(s => <button key={s.v} role="radio" aria-checked={Math.abs(m.duration - s.v) < 0.01} onClick={() => set({ duration: s.v })}>{s.label}</button>)}</div>
    {!whole && !(next && next.zoom <= 1.01 && next.at - end < 30) && <details className="group" open><summary>Zoom back out</summary><div className="after"><span>after</span><Num value={hold} set={setHold} f={n('hold', '', 0.5, 0, 600)} /><span>seconds</span><button onClick={back}><Camera />Add</button></div></details>}
    <details className="group"><summary>More options</summary><Fields row={m} set={set} list={[n('at', 'Starts at', 0.1, 0), n('duration', 'Takes', 0.1, 0), n('x', 'Center x', 10), n('y', 'Center y', 10), pick('ease', 'Feel', EASES), slide('shake', 'Shake', 0, 3, 0.1, 0, 5)]} /></details>
    <p className="hint">The camera arrives here and stays until its next move.</p>
  </>
}

const SIZES = [{ v: '1920x1080', label: 'Landscape 16:9' }, { v: '1080x1920', label: 'Phone 9:16' }, { v: '1080x1080', label: 'Square 1:1' }, { v: '2560x1080', label: 'Wide 21:9' }]
const LOOKS: Record<string, string[]> = { Dusk: ['#1b2a52', '#3b5b8c', '#d98f6c'], Lagoon: ['#0c3b4a', '#1f8a8a', '#bfe3c0'], Orchid: ['#2b1b4d', '#8a4f9e', '#f2b8a0'], Meadow: ['#24452f', '#6f9f54', '#f0dc92'], Slate: ['#2a3140', '#525d73'], Paper: ['#d9dee8', '#f4f6fa'] }

const QUALITY = [1080, 1440, 2160].map(v => ({ v, label: QUALITIES[v as keyof typeof QUALITIES] }))
function ProjectPanel({ p }: { p: Project }) {
  const s = p.settings, set = (patch: Row) => void edit([{ op: 'set_project', patch }], 'Change project settings'), size = `${s.width}x${s.height}`
  const desk = (patch: Row) => set({ desktop: patch }), bg = (patch: Row) => set({ background: patch })
  return <>
    <header><h2>Desktop</h2></header>
    <Fields row={{ name: s.name, size, quality: s.quality, fps: s.fps, duration: s.duration }} set={x => { if ('size' in x) { const [width, height] = String(x.size).split('x').map(Number); set({ width, height }) } else set(x) }}
      list={[t('name', 'Project name'), { ...pick('size', 'Shape', SIZES.some(o => o.v === size) ? SIZES : [...SIZES, { v: size, label: `${s.width} × ${s.height}` }]), wide: true }, { ...pick('quality', 'Quality', QUALITY.some(o => o.v === s.quality) ? QUALITY : [{ v: s.quality, label: `${s.quality}p` }, ...QUALITY]), wide: true }, pick('fps', 'Frame rate', [24, 25, 30, 50, 60]), n('duration', 'Length (s)', 1, 0.1, 7200)]} />
    <details className="group" open><summary>Wallpaper</summary>
      <div className="swatches">{Object.entries(LOOKS).map(([name, colors]) => <button key={name} title={name} aria-label={name} className={String(colors) === String(s.background.colors) ? 'on' : ''} style={{ background: `linear-gradient(120deg,${colors.join(',')})` }} onClick={() => bg({ colors, assetId: '' })} />)}</div>
      <Fields row={s.background} set={bg} list={[pick('assetId', 'Picture', [{ v: '', label: 'None' }, ...p.assets.filter(a => a.kind === 'image').map(a => ({ v: a.id, label: a.name }))]), n('angle', 'Angle', 5), n('dim', 'Darken', 0.05, 0, 1)]} /></details>
    <details className="group" open><summary>Window style</summary><Fields row={s.desktop} set={desk} list={[pick('style', 'Style', [{ v: 'mac', label: 'Mac' }, { v: 'windows', label: 'Windows' }]), t('clock', 'Clock'), check('bar', s.desktop.style === 'mac' ? 'Show the menu bar' : 'Show the taskbar'), ...(s.desktop.style === 'mac' && s.desktop.bar ? [t('app', 'App name')] : [])]} /></details>
  </>
}

function Several({ p, ids }: { p: Project; ids: string[] }) {
  const at = [...p.layers, ...p.audio].filter(x => ids.includes(x.id)).map(x => [x.start, x.start + x.duration]).concat(p.camera.filter(x => ids.includes(x.id)).map(x => [x.at, x.at + x.duration]))
  const from = Math.min(...at.map(a => a[0])), to = Math.max(...at.map(a => a[1])), layers = p.layers.some(l => ids.includes(l.id))
  return <aside className="inspector" aria-label="Settings"><header><h2>{ids.length} items selected</h2></header>
    {!!at.length && <p className="hint">From {from.toFixed(1)} to {to.toFixed(1)} seconds. Drag any of them to move them all together.</p>}
    <div className="many">{layers && <button onClick={duplicatePicked}><Copy />Duplicate</button>}<button onClick={() => removePicked()}><Trash2 />Delete</button><button title="Shift+Delete" onClick={() => removePicked(true)}>Delete and close the gap</button><button onClick={() => select(null)}>Clear selection</button></div>
    <p className="hint">Shift-click a block to add it or take it out.</p></aside>
}
export function Inspector() {
  const { project: p, selected, picks } = useView()!
  if (picks.length > 1) return <Several p={p} ids={picks} />
  const l = p.layers.find(l => l.id === selected), m = p.camera.find(m => m.id === selected), a = p.audio.find(a => a.id === selected), k = p.markers.find(k => k.id === selected)
  const simple = (title: string, row: Row, list: Field[], ops: [Edit['op'], Edit['op']], extra?: React.ReactNode) => <>
    <header><h2>{title}</h2><button className="icon" aria-label="Delete" title="Delete" onClick={() => { select(null); void edit([{ op: ops[1], id: row.id } as Edit], `Delete ${title.toLowerCase()}`) }}><Trash2 /></button></header>
    <Fields list={list} row={row} set={patch => void edit([{ op: ops[0], id: row.id, patch } as Edit], `Change ${title.toLowerCase()}`)} />{extra}</>
  return <aside className="inspector" aria-label="Settings" key={selected ?? 'project'}>
    {l ? <LayerPanel l={l} p={p} />
      : m ? <CameraPanel m={m} p={p} />
      : a ? simple('Sound', a, [t('name', 'Name'), slide('volume', 'Volume', 0, 1.5, 0.05, 0, 4), n('start', 'Starts at', 0.1, 0), n('duration', 'Lasts', 0.1, 0.05), n('offset', 'Skip first (s)', 0.1, 0), n('fadeIn', 'Fade in', 0.1, 0), n('fadeOut', 'Fade out', 0.1, 0), check('voice', 'Someone is speaking in it'), ...(a.voice ? [] : [n('duck', 'Quieter under speech (dB)', 1, 0, 40)])], ['update_audio', 'remove_audio'], a.link ? <><p className="hint">Moves together with its video. Drag either end to let the sound start earlier or last longer than the picture.</p><button className="wide" onClick={() => edit([{ op: 'update_audio', id: a.id, patch: { link: '' } }], 'Unlink sound')}><Unlink />Unlink from its video</button></> : undefined)
      : k ? simple('Section', k, [t('name', 'Name'), n('at', 'At', 0.1, 0)], ['update_marker', 'remove_marker'])
      : <ProjectPanel p={p} />}
  </aside>
}
/** Pushes in on a window, or back out to the whole desktop. */
export function addCamera(p: Project, selected: string | null) {
  const l = p.layers.find(l => l.id === selected), cam = cameraAt(p, player.time), { width: W, height: H } = p.settings, at = Math.round(player.time * 100) / 100
  const move = l && l.type !== 'cursor' ? framing(p, l) : cam.zoom > 1.01 ? { x: W / 2, y: H / 2, zoom: 1 } : { x: W / 2, y: H / 2, zoom: 1.4 }
  const id = `camera-${Math.random().toString(36).slice(2, 7)}`
  void edit([{ op: 'add_camera', move: { id, at, ...move } }], 'Add camera move').then(() => select(id))
}
