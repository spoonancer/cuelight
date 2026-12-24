import { useEffect, useRef, useState } from 'react'
import { Copy, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { notify, post, select, useView } from './client.ts'
import { player } from './player.ts'
import { clock } from './timeline.tsx'

type Entry = { id: string; name: string; duration: number; width: number; height: number; modified: number }
export const openProjects = () => dispatchEvent(new CustomEvent('projects'))

function ago(ms: number) {
  const s = (Date.now() - ms) / 1000, f = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  return s < 60 ? 'just now' : s < 3600 ? f.format(-Math.floor(s / 60), 'minute') : s < 86400 ? f.format(-Math.floor(s / 3600), 'hour') : s < 86400 * 7 ? f.format(-Math.floor(s / 86400), 'day') : new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function ProjectBrowser({ close }: { close: () => void }) {
  const { project: p, notice } = useView()!, ref = useRef<HTMLDialogElement>(null)
  const [list, setList] = useState<Entry[] | null>(null), [find, setFind] = useState(''), [sort, setSort] = useState('recent'), [naming, setNaming] = useState<string | null>(null), [sure, setSure] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const load = () => fetch('/api/projects').then(r => r.json()).then(setList).catch(() => notify('Your projects could not be listed.', true))
  useEffect(() => { player.pause(); ref.current!.showModal(); void load() }, [])
  const act = async (path: string, body: object, then: () => void = () => void load()) => { setBusy(true); try { await post(path, body); then() } catch (e) { notify((e as Error).message, true) } setBusy(false) }
  const open = (path: string, body: object) => act(path, body, () => { select(null); player.seek(0); ref.current?.close() })
  const rename = (x: Entry, name: string) => { setNaming(null); if (name.trim() && name !== x.name) void act('/api/projects/rename', { id: x.id, name }) }
  const shown = (list ?? []).filter(x => x.name.toLowerCase().includes(find.trim().toLowerCase())).sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'long' ? b.duration - a.duration : b.modified - a.modified)
  return <dialog ref={ref} className="browser" aria-label="Projects" onClose={close} onClick={e => { if (e.target === ref.current) ref.current!.close() }}><div>
    <header><h2>Projects</h2>
      <div className="find"><Search /><input type="search" aria-label="Find a project" placeholder="Find a project" value={find} onChange={e => setFind(e.target.value)} /></div>
      <select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value)}><option value="recent">Last edited</option><option value="name">Name</option><option value="long">Longest</option></select>
      <button className="primary" disabled={busy} onClick={() => open('/api/projects/create', { name: 'Untitled' })}><Plus />New project</button>
      <button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
    <div className="grid">
      {notice?.bad && <p className="bad" style={{ gridColumn: '1 / -1' }} role="alert">{notice.text}</p>}
      {list && !shown.length && <p className="none">{find ? `No project is called "${find}".` : 'There are no projects here yet.'}</p>}
      {shown.map(x => <article key={x.id} className={x.id === p.id ? 'card on' : 'card'}>
        <button disabled={busy} aria-label={`Open ${x.name}`} onClick={() => x.id === p.id ? ref.current!.close() : void open('/api/projects/open', { id: x.id })}><img alt="" loading="lazy" src={`/api/projects/thumb?id=${encodeURIComponent(x.id)}&v=${Math.round(x.modified)}`} onError={e => { e.currentTarget.removeAttribute('src') }} /></button>
        <div className="under"><div>{naming === x.id ? <input autoFocus aria-label="Project name" defaultValue={x.name} maxLength={120} onFocus={e => e.currentTarget.select()} onBlur={e => rename(x, e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.currentTarget.value = x.name; e.currentTarget.blur() } }} />
          : <><strong title={x.name}>{x.name}</strong><small>{x.id === p.id ? 'Open now' : ago(x.modified)}, {clock(x.duration).slice(0, -3)}</small></>}</div>
          {naming !== x.id && <><button className="icon" aria-label={`Rename ${x.name}`} title="Rename" onClick={() => setNaming(x.id)}><Pencil /></button>
            <button className="icon" aria-label={`Duplicate ${x.name}`} title="Duplicate" disabled={busy} onClick={() => act('/api/projects/duplicate', { id: x.id })}><Copy /></button>
            <button className="icon" aria-label={`Delete ${x.name}`} title="Delete" onClick={() => setSure(x.id)}><Trash2 /></button></>}</div>
        {sure === x.id && <div className="sure" role="alert"><p>Move this project to the {/Win/.test(navigator.platform) ? 'Recycle Bin' : 'Trash'}?</p><div><button autoFocus onClick={() => setSure(null)}>Cancel</button><button className="danger" disabled={busy} onClick={() => { setSure(null); void act('/api/projects/delete', { id: x.id }) }}>Delete</button></div></div>}
      </article>)}
    </div></div></dialog>
}
