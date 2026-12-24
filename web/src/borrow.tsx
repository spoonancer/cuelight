import { useEffect, useRef, useState } from 'react'
import { Box, Palette, Volume2, X } from 'lucide-react'
import type { Asset } from '../../shared/schema.ts'
import { notify, post, useView } from './client.ts'
import { player } from './player.ts'

/** Copies files over from another project. Neither project changes when the other one does. */
export function ImportFromProject({ close }: { close: () => void }) {
  const here = useView()!.project.id, ref = useRef<HTMLDialogElement>(null)
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null), [id, setId] = useState(''), [files, setFiles] = useState<Asset[] | null>(null), [picked, setPicked] = useState<string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const get = (url: string) => fetch(url).then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d })
  useEffect(() => { player.pause(); ref.current!.showModal(); get('/api/projects').then((l: { id: string; name: string }[]) => { const others = l.filter(p => p.id !== here); setList(others); setId(others[0]?.id ?? '') }).catch(e => setError(e.message)) }, [])
  useEffect(() => {
    if (!id) return
    let live = true; setFiles(null); setPicked([]); setError('')
    get(`/api/projects/assets?id=${encodeURIComponent(id)}`).then(f => { if (live) setFiles(f) }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [id])
  const take = async () => {
    setBusy(true); setError('')
    try { const got = await post<Asset[]>('/api/assets/from-project', { id, assets: picked }); notify(got.length === 1 ? `Imported ${got[0].name}.` : `Imported ${got.length} files.`); ref.current?.close() } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  return <dialog ref={ref} className="borrow" aria-label="Import from another project" onClose={close}><div className="sheet"><header><h2>Import from another project</h2><button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
    {list && !list.length ? <p className="hint">You have no other projects yet.</p> : <div className="from">
      <div className="which">{list?.map(p => <button key={p.id} title={p.name} aria-pressed={p.id === id} onClick={() => setId(p.id)}><span>{p.name}</span></button>)}</div>
      <div className="shelf">{files && !files.length && <p className="hint">This project has no files.</p>}
        {files?.map(a => <button key={a.id} title={a.name} aria-pressed={picked.includes(a.id)} onClick={() => setPicked(p => p.includes(a.id) ? p.filter(x => x !== a.id) : [...p, a.id])}>
          <div className="pic">{a.kind === 'audio' ? <Volume2 /> : a.kind === 'lut' ? <Palette /> : a.kind === 'model' ? <Box /> : <img alt="" loading="lazy" src={`/api/projects/media?id=${encodeURIComponent(id)}&file=${encodeURIComponent(a.kind === 'video' ? `${a.id}.poster.png` : a.file)}`} />}</div><span>{a.name}</span></button>)}</div>
    </div>}
    {error && <p className="bad" role="alert">{error}</p>}
    <div className="go"><p className="hint">Files are copied, so the projects stay separate.</p>
      {!!files?.length && <button onClick={() => setPicked(picked.length === files.length ? [] : files.map(a => a.id))}>{picked.length === files.length ? 'Select none' : 'Select all'}</button>}
      <button className="primary" disabled={busy || !picked.length} onClick={take}>{picked.length > 1 ? `Import ${picked.length} files` : 'Import'}</button></div>
  </div></dialog>
}
