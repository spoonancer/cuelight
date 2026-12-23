import { useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react'
import { placeAsset, useView } from './client.ts'
import { mediaUrl, player } from './player.ts'
import { clock } from './timeline.tsx'

/** Looks at or listens to a file. Nothing in the video changes. */
export function PreviewDialog({ id, show, close }: { id: string; show: (id: string) => void; close: () => void }) {
  const { project: p } = useView()!, ref = useRef<HTMLDialogElement>(null), i = p.assets.findIndex(a => a.id === id), a = p.assets[i]
  useEffect(() => { player.pause(); ref.current!.showModal() }, [])
  useEffect(() => { if (!a) ref.current?.close() }, [a])
  if (!a) return null
  const step = (by: number) => { const n = p.assets[i + by]; if (n) show(n.id) }
  const facts = [a.width && a.height ? `${a.original?.width ?? a.width} × ${a.original?.height ?? a.height}` : '', a.duration ? clock(a.duration) : '', a.kind === 'video' && a.hasAudio === false ? 'No sound' : ''].filter(Boolean).join(', ')
  return <dialog ref={ref} className="preview" onClose={close} onClick={e => { if (e.target === ref.current) ref.current!.close() }}
    onKeyDown={e => { if ((e.target as HTMLElement).closest('video, audio')) return; if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1) }}><div className="sheet">
    <header><h2>{a.name}</h2><button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
    <div className="show">{a.kind === 'image' ? <img key={a.id} alt={a.name} src={mediaUrl(a.file)} /> : a.kind === 'video' ? <video key={a.id} controls autoPlay src={mediaUrl(a.file)} /> : a.kind === 'lut' ? <p>A color look. Add it to use it on the selected layer, or on the whole video when nothing is selected.</p> : a.kind === 'model' ? <p>A 3D model. Add it to put it in a 3D scene.</p> : <audio key={a.id} controls autoPlay src={mediaUrl(a.file)} />}</div>
    <footer><button className="icon" aria-label="Previous file" title="Previous file" disabled={i < 1} onClick={() => step(-1)}><ChevronLeft /></button><button className="icon" aria-label="Next file" title="Next file" disabled={i >= p.assets.length - 1} onClick={() => step(1)}><ChevronRight /></button><small>{facts}</small>
      <button onClick={() => { ref.current!.close(); void placeAsset(a, player.time) }}><Plus />Add at the playhead</button></footer>
  </div></dialog>
}
