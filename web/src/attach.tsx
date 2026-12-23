import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, FileText, LoaderCircle, Pencil, Square, Undo2, Video, Volume2, X } from 'lucide-react'
import type { Attached } from '../../server/attach.ts'
import { notify, post } from './client.ts'
import { player } from './player.ts'

/** A file waiting to be sent with the next message. */
export type Chip = Attached & { use: boolean; busy?: boolean; key: string }
export const pictureOf = (id: string) => `/attached/${id}`
const send = async (body: Blob, name: string): Promise<Attached> => { const r = await fetch(`/api/attach?name=${encodeURIComponent(name)}`, { method: 'POST', body }), d = await r.json(); if (!r.ok) throw new Error(d.error); return d }

const kept = { project: '', chips: [] as Chip[] }
/** Files for one message. They start over when another project is opened. */
export function useChips(project: string) {
  const [chips, show] = useState<Chip[]>(() => kept.project === project ? kept.chips : []), at = useRef(project)
  // Kept outside, so files that are waiting survive hiding the panel.
  const set = (f: Chip[] | ((c: Chip[]) => Chip[])) => { kept.chips = typeof f === 'function' ? f(kept.chips) : f; show(kept.chips) }
  useEffect(() => { at.current = project; if (kept.project !== project) { kept.project = project; set([]) } }, [project])
  const put = async (name: string, get: () => Promise<Attached>, use = false) => {
    const key = Math.random().toString(36).slice(2), here = at.current
    set(c => [...c, { key, id: '', name, kind: 'image', use, busy: true }])
    try { const a = await get(); if (at.current === here) set(c => c.map(x => x.key === key ? { ...a, key, use: use || a.kind === 'audio' || !!a.assetId } : x)) }
    catch (e) { set(c => c.filter(x => x.key !== key)); notify((e as Error).message, true) }
  }
  return {
    chips, clear: () => set([]), drop: (key: string) => set(c => c.filter(x => x.key !== key)),
    turn: (key: string) => set(c => c.map(x => x.key === key ? { ...x, use: !x.use } : x)),
    files: (list: Iterable<File>) => { const all = [...list], room = 10 - chips.length; if (all.length > room) notify('You can attach up to 10 files to one message.', true); for (const f of all.slice(0, Math.max(0, room))) void put(f.name || 'Pasted picture.png', () => send(f, f.name || 'Pasted picture.png')) },
    asset: (id: string, name: string) => void put(name, () => post<Attached>('/api/attach/asset', { id }), true),
    frame: () => { player.pause(); void put('This frame', () => post<Attached>('/api/attach/frame', { t: player.time })) },
    redraw: async (key: string, picture: Blob, name: string) => { try { const a = await send(picture, name.replace(/\.\w+$/, '') + '.png'); set(c => c.map(x => x.key === key ? { ...x, ...a, assetId: undefined, use: false } : x)) } catch (e) { notify((e as Error).message, true) } },
  }
}

export function Chips({ chips, drop, turn, redraw }: Pick<ReturnType<typeof useChips>, 'chips' | 'drop' | 'turn' | 'redraw'>) {
  const [marking, mark] = useState<Chip | null>(null)
  if (!chips.length) return null
  return <><ul className="enclosed" aria-label="Attached files">{chips.map(c => <li key={c.key}>
    {c.busy ? <span className="shot"><LoaderCircle className="spin" /></span> : c.kind === 'image' ? <button type="button" className="shot" title="Draw on it to show what you mean" aria-label={`Draw on ${c.name}`} onClick={() => mark(c)}><img alt="" src={pictureOf(c.id)} /><Pencil /></button> : <Thumb file={c} />}
    <div><span title={c.name}>{c.name}</span>
      {!c.busy && (c.kind === 'text' ? <small>Text to read</small> : c.kind === 'audio' || c.assetId ? <small>To use in the video</small> : <select aria-label={`What to do with ${c.name}`} value={c.use ? 'use' : 'look'} onChange={() => turn(c.key)}><option value="look">Only look at it</option><option value="use">Use it in the video</option></select>)}</div>
    <button type="button" className="icon" aria-label={`Remove ${c.name}`} title="Remove" onClick={() => drop(c.key)}><X /></button></li>)}</ul>
    {marking && <Markup chip={marking} close={() => mark(null)} done={b => { void redraw(marking.key, b, marking.name); mark(null) }} />}</>
}
export function Thumb({ file: f }: { file: Attached }) {
  const [gone, setGone] = useState(false)
  return <span className="shot">{(f.kind === 'image' || f.kind === 'video') && !gone ? <img alt="" src={pictureOf(f.id)} onError={() => setGone(true)} /> : f.kind === 'audio' ? <Volume2 /> : f.kind === 'text' ? <FileText /> : <Video />}</span>
}

type Mark = { tool: 'pen' | 'arrow' | 'box'; at: [number, number][] }
const TOOLS = [['arrow', 'Arrow', ArrowUpRight], ['box', 'Box', Square], ['pen', 'Draw', Pencil]] as const
/** Draws on a picture before it is sent, to point at things. */
function Markup({ chip, close, done }: { chip: Chip; close: () => void; done: (b: Blob) => void }) {
  const ref = useRef<HTMLDialogElement>(null), canvas = useRef<HTMLCanvasElement>(null), image = useRef<HTMLImageElement | null>(null), now = useRef<Mark | null>(null)
  const [tool, setTool] = useState<Mark['tool']>('arrow'), [marks, setMarks] = useState<Mark[]>([])
  const draw = () => {
    const c = canvas.current, im = image.current; if (!c || !im) return
    const g = c.getContext('2d')!, w = Math.max(4, c.width / 240)
    g.drawImage(im, 0, 0, c.width, c.height); g.lineCap = g.lineJoin = 'round'
    for (const m of [...marks, ...(now.current ? [now.current] : [])]) for (const [color, width] of [['#fff', w * 1.9], ['#ff2d2d', w]] as const) {
      g.strokeStyle = color; g.lineWidth = width; g.beginPath()
      const [x0, y0] = m.at[0], [x1, y1] = m.at.at(-1)!
      if (m.tool === 'box') g.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0))
      else if (m.tool === 'pen') m.at.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y))
      else { const a = Math.atan2(y1 - y0, x1 - x0), h = w * 6; g.moveTo(x0, y0); g.lineTo(x1, y1); for (const d of [2.6, -2.6]) { g.moveTo(x1, y1); g.lineTo(x1 + Math.cos(a + d) * h, y1 + Math.sin(a + d) * h) } }
      g.stroke()
    }
  }
  useEffect(() => { ref.current!.showModal(); const im = new Image(); im.onload = () => { image.current = im; const c = canvas.current; if (c) { c.width = im.naturalWidth; c.height = im.naturalHeight; draw() } }; im.src = pictureOf(chip.id) }, [])
  useEffect(draw, [marks])
  const at = (e: React.PointerEvent): [number, number] => { const c = canvas.current!, b = c.getBoundingClientRect(); return [(e.clientX - b.left) / b.width * c.width, (e.clientY - b.top) / b.height * c.height] }
  const lift = () => { const m = now.current; now.current = null; if (m && Math.hypot(m.at.at(-1)![0] - m.at[0][0], m.at.at(-1)![1] - m.at[0][1]) + m.at.length > 6) setMarks(x => [...x, m]); else draw() }
  return <dialog ref={ref} className="markup" onClose={close}><div className="sheet"><header><h2>Show what you mean</h2><button type="button" className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
    <canvas ref={canvas} aria-label="Picture to draw on" onPointerDown={e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); now.current = { tool, at: [at(e)] } }}
      onPointerMove={e => { const m = now.current; if (!m) return; m.at = m.tool === 'pen' ? [...m.at, at(e)] : [m.at[0], at(e)]; draw() }} onPointerUp={lift} onPointerCancel={() => { now.current = null; draw() }} />
    <footer><div className="marktools" role="radiogroup" aria-label="Tool">{TOOLS.map(([id, name, Icon]) => <button type="button" key={id} role="radio" aria-checked={tool === id} onClick={() => setTool(id)}><Icon />{name}</button>)}</div>
      <button type="button" disabled={!marks.length} onClick={() => setMarks(m => m.slice(0, -1))}><Undo2 />Undo</button>
      <button type="button" className="primary" disabled={!marks.length} onClick={() => canvas.current!.toBlob(b => { if (b) done(b) }, 'image/png')}>Use this</button></footer></div></dialog>
}
