/** Where people add plugins and use what they bring. */
import { useEffect, useRef, useState } from 'react'
import { Blocks, Copy, ExternalLink, FileUp, FolderOpen, FolderSync, Puzzle, Trash2, TriangleAlert, X } from 'lucide-react'
import type { Asset, Filter, Layer, Project } from '../../../shared/schema.ts'
import { AI_PROMPT, defaultOf, fill, GUIDE_LINK, visualOf, works, type Plugin, type Staged } from '../../../shared/plugins.ts'
import { edit, notify, post } from '../client.ts'
import { Control, n, pick, type Row } from '../fields.tsx'
import { openSettings } from '../settings.tsx'
import { showPanel } from '../workspace.tsx'
import { addVisual, command, fieldFor, panelKey, usePlugins, working } from './host.ts'

const oops = (e: unknown) => notify((e as Error).message, true)
const source = (p: { from: Plugin['from'] }) => p.from.kind === 'github' ? p.from.url.replace('https://', '') : p.from.kind === 'folder' ? `Your folder ${p.from.path}` : `From the file ${p.from.name}`
const brings = (m: Staged['manifest']) => ([[m.layers.length, 'visual'], [m.effects.length, 'effect'], [m.panels.length, 'panel'], [m.commands.length, 'command'], [m.tools.length, 'assistant tool']] as [number, string][]).filter(x => x[0]).map(([k, w]) => `${k} ${w}${k > 1 ? 's' : ''}`).join(', ')
const Asks = ({ list }: { list: Plugin['asks'] }) => <ul className="wants">{list.map(a => <li key={a.key} className={a.risky ? 'risky' : ''}>{a.risky && <TriangleAlert />}<span>{a.text}.</span></li>)}</ul>

export function PluginsPage() {
  const list = usePlugins(), [link, setLink] = useState(''), [found, setFound] = useState<Staged | null>(null), [busy, setBusy] = useState(''), [doomed, setDoomed] = useState(''), file = useRef<HTMLInputElement>(null), [folder, setFolder] = useState<string | null>(null)
  useEffect(() => { void post('/api/plugins/look', {}).catch(() => {}) }, [])
  const during = async (what: string, f: () => Promise<unknown>) => { setBusy(what); try { await f() } catch (e) { oops(e) } setBusy('') }
  const look = (o: { link?: string; folder?: string }) => during('Getting the plugin', async () => { setFound(await post<Staged>('/api/plugins/stage', o)); setLink(''); setFolder(null) })
  const unpack = (f: File) => during('Reading the plugin', async () => { const r = await fetch(`/api/plugins/file?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f }), v = await r.json(); if (!r.ok) throw new Error(v.error); setFound(v) })
  const choose = () => during('', async () => { const r = await post<{ path: string | null; picker: boolean }>('/api/plugins/pick', {}); if (r.path) await look({ folder: r.path }); else if (!r.picker) setFolder('') })
  const add = () => during('Adding the plugin', async () => { await post('/api/plugins/accept', { token: found!.token }); notify(`${found!.manifest.name} is ready to use.`); setFound(null) })
  const update = (p: Plugin) => during('Updating', async () => { const r = await post<{ ask?: Staged; done?: string }>('/api/plugins/update', { id: p.id }); if (r.ask) setFound(r.ask); else notify(`Updated ${p.manifest?.name ?? p.id} to ${r.done}.`) })
  const act = (path: string, body: object) => void post(`/api/plugins/${path}`, body).catch(oops)
  if (found) {
    const m = found.manifest
    return <div className="review"><h3>{found.replaces ? `Update ${m.name} to ${m.version}?` : `Add ${m.name}?`}</h3>
      <p className="hint">{[`Version ${m.version}`, m.author && `by ${m.author}`].filter(Boolean).join(' ')}. {source(found)}</p>
      {m.about && <p>{m.about}</p>}{brings(m) && <p>Adds {brings(m)}.</p>}
      {found.asks.length ? <><h4>It asks to</h4><Asks list={found.asks} />{m.access.why && <p className="quote">The maker says: “{m.access.why}”</p>}</> : <p>It only draws and shows its own panels. It can't see your project, files or the internet.</p>}
      {found.asks.some(a => a.risky) && <p className="bad" role="alert">Only add this if you trust who made it.</p>}
      <footer><button autoFocus onClick={() => setFound(null)}>Cancel</button><button className="primary" disabled={!!busy} onClick={add}>{found.replaces ? 'Allow and update' : found.asks.length ? 'Allow and add' : 'Add plugin'}</button></footer></div>
  }
  return <div className="plugins">
    <p>Plugins add new visuals, effects, panels and tools to Cuelight. Anyone can make one and share it.</p>
    <h4>Add a plugin</h4>
    <form className="getone" onSubmit={e => { e.preventDefault(); if (link.trim()) void look({ link }) }}><input aria-label="GitHub link of a plugin" placeholder="Paste its GitHub link" value={link} onChange={e => setLink(e.target.value)} /><button className="primary" disabled={!link.trim() || !!busy}>Look at it</button></form>
    <div className="acts"><button disabled={!!busy} onClick={() => file.current!.click()}><FileUp />From a file</button><button disabled={!!busy} title="For making your own. It loads again whenever you save a file in that folder" onClick={choose}><FolderSync />From a folder I'm working in</button></div>
    <input ref={file} type="file" hidden accept=".cuelight-plugin,.gz,.tgz" onChange={e => { const f = e.target.files?.[0]; if (f) void unpack(f); e.target.value = '' }} />
    {folder !== null && <form className="getone" onSubmit={e => { e.preventDefault(); void look({ folder }) }}><input autoFocus aria-label="Folder of the plugin" value={folder} onChange={e => setFolder(e.target.value)} /><button disabled={!folder.trim()}>Use this folder</button></form>}
    {busy && <p className="hint working" role="status">{busy}</p>}
    <h4>Your plugins</h4>
    {!list.length && <p className="hint">You haven't added any yet. The examples in the guide are a good first try.</p>}
    {list.map(p => { const m = p.manifest; return <div className="plug" key={p.id}>
      <label className="setting"><span><strong>{m?.name ?? p.id}</strong> <small>{[m?.version, m?.author && `by ${m.author}`].filter(Boolean).join(' ')}</small></span><input type="checkbox" aria-label={`Use ${m?.name ?? p.id}`} checked={p.on} onChange={e => act('turn', { id: p.id, on: e.target.checked })} /></label>
      {m?.about && <p>{m.about}</p>}<p className="hint from">{source(p)}</p>
      {p.asks.length > 0 && <div className="asking"><p>{p.on ? 'This version asks for more than you agreed to:' : 'Before you can use it, it asks to:'}</p><Asks list={p.asks} /><div><button className="primary" onClick={() => act('allow', { id: p.id })}>Allow</button></div></div>}
      {p.problem && <p className="bad problem">{p.problem.split('\n')[0]}</p>}
      {doomed === p.id ? <div className="asking" role="alert"><p>Remove {m?.name ?? p.id}? Videos that use it keep their place for it, and show it again if you add it back.{p.from.kind === 'folder' ? ' Your folder is not deleted.' : ''}</p><div><button className="danger" onClick={() => { setDoomed(''); act('remove', { id: p.id }) }}>Remove plugin</button><button onClick={() => setDoomed('')}>Cancel</button></div></div>
        : <div className="acts">{p.update && <button className="primary" disabled={!!busy} onClick={() => update(p)}>Update to {p.update}</button>}{works(p) && p.manifest.panels.map(x => <button key={x.id} onClick={() => showPanel(panelKey(p.id, x.id))}>Open {x.name}</button>)}<button onClick={() => act('show', { id: p.id })}><FolderOpen />Show files</button><button onClick={() => setDoomed(p.id)}><Trash2 />Remove</button></div>}
    </div> })}
    <h4>Make your own</h4>
    <p>You don't need to know how to code. Give this prompt to an AI that can write files, such as Claude Code or Codex, and tell it what you want.</p>
    <div className="acts"><button onClick={() => void navigator.clipboard.writeText(AI_PROMPT).then(() => notify('Copied. Paste it into your AI, then describe the plugin you want.'), oops)}><Copy />Copy the AI prompt</button><button onClick={() => window.open(GUIDE_LINK)}><ExternalLink />Read the guide</button></div>
  </div>
}

/** The visuals and commands of plugins, in the media panel. */
export function PluginButtons() {
  const list = working(usePlugins()), all = list.flatMap(p => [...p.manifest.layers.map(l => ({ p, id: l.id, name: l.name, about: l.about || p.manifest.name })), ...p.manifest.effects.map(l => ({ p, id: l.id, name: l.name, about: `${l.about || p.manifest.name}. Goes on what is selected` }))]), does = list.flatMap(p => p.manifest.commands.map(c => ({ p, c })))
  return <><div className="fileshead"><h2>Plugins</h2><button className="icon" aria-label="Get and manage plugins" title="Get and manage plugins" onClick={() => openSettings('plugins')}><Puzzle /></button></div>
    {all.length + does.length ? <div className="kinds two files2 plugkinds">{all.map(x => <button key={`${x.p.id}/${x.id}`} title={x.about} onClick={() => addVisual(x.p, x.id)}><Blocks /><span>{x.name}</span></button>)}{does.map(({ p, c }) => <button key={`${p.id}:${c.id}`} title={p.manifest.name} onClick={() => void command(p, c.id)}><Puzzle /><span>{c.name}</span></button>)}</div> : <div className="kinds two solo plugkinds"><button onClick={() => openSettings('plugins')}><Puzzle /><span>Get plugins</span></button></div>}</>
}

const pictures = (p: Project) => [{ v: '', label: 'None' }, ...p.assets.filter((a: Asset) => a.kind === 'image').map(a => ({ v: a.id, label: a.name }))]
const Gone = ({ use }: { use: string }) => <div className="asking"><p>{use === 'cuelight/character' ? 'Characters are no longer part of Cuelight. This one was kept, hidden, so nothing is lost from your project.' : `This was made with the plugin “${use.split('/')[0]}”, which is turned off or not installed.`}</p><div><button onClick={() => openSettings('plugins')}>Open plugins</button></div></div>
function Settings({ use, props, set, p }: { use: string; props: Row; set: (props: Row) => void; p: Project }) {
  const f = visualOf(usePlugins(), use); if (!f) return <Gone use={use} />
  const list = f.visual.fields, row = fill(list, props), files = pictures(p)
  if (!list.length) return null
  return <div className="fields">{list.map(x => <div key={x.key} className={['long', 'text'].includes(x.kind) || x.min !== undefined && x.max !== undefined && x.kind === 'number' ? 'whole' : ''} title={x.about || undefined}><Control f={fieldFor(x, files)} row={row} set={set} /></div>)}</div>
}
/** The settings of a layer that a plugin draws. */
export function PluginFields({ l, p, set }: { l: Extract<Layer, { type: 'plugin' }>; p: Project; set: (patch: Row) => void }) {
  const f = visualOf(usePlugins(), l.use)
  return <><Settings use={l.use} props={l.props} p={p} set={props => set({ props })} />{f && f.plugin.problem && <p className="bad problem">{f.plugin.problem.split('\n')[0]}</p>}{f && !!f.visual.fields.length && <button className="wide" onClick={() => set({ props: Object.fromEntries(f.visual.fields.map(x => [x.key, defaultOf(x)])) })}>Start over with its settings</button>}</>
}
export function PluginEffects({ l, p }: { l: Layer; p: Project }) {
  const all = working(usePlugins()).flatMap(x => x.manifest.effects.map(e => ({ v: `${x.id}/${e.id}`, label: e.name, e }))), put = (filters: Filter[], label: string) => void edit([{ op: 'update_layer', id: l.id, patch: { filters } }], label)
  if (!all.length && !l.filters.length) return null
  return <details className="group" open={!!l.filters.length || undefined}><summary>Plugin effects<small>{l.filters.length || ''}</small></summary>
    {l.filters.map((f, i) => { const change = (x: Partial<Filter>) => put(l.filters.map((y, j) => j === i ? { ...y, ...x } : y), 'Change effect'); return <div className="item" key={i}>
      <strong>{all.find(a => a.v === f.use)?.label ?? f.use}</strong>
      <Settings use={f.use} props={f.props} p={p} set={props => change({ props: { ...f.props, ...props } as Filter['props'] })} />
      <div className="fields"><Control f={pick('when', 'Runs', [{ v: 'always', label: 'All the time' }, { v: 'enter', label: 'While arriving' }, { v: 'exit', label: 'While leaving' }])} row={f as unknown as Row} set={x => change(x as Partial<Filter>)} />{f.when !== 'always' && <Control f={n('duration', 'Takes', 0.1, 0.05, 30)} row={f as unknown as Row} set={x => change(x as Partial<Filter>)} />}</div>
      <div className="itemtools"><button className="icon" aria-label="Remove" onClick={() => put(l.filters.filter((_, j) => j !== i), 'Remove effect')}><X /></button></div></div> })}
    {all.length > 0 && <select aria-label="Add a plugin effect" value="" onChange={e => { const x = all.find(a => a.v === e.target.value); if (x) put([...l.filters, { use: x.v, props: {}, when: x.e.when, duration: x.e.duration }], `Add ${x.label}`) }}><option value="">Add an effect</option>{all.map(a => <option key={a.v} value={a.v}>{a.label}</option>)}</select>}
  </details>
}
