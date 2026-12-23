import { arrange } from './workspace.tsx'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Bot, Check, Cpu, Download, Clapperboard, FolderOpen, Palette, Plug, Puzzle, SlidersHorizontal, AudioLines, Trash2, X } from 'lucide-react'
import { ACCENTS, QUALITIES, SIZES, THEMES, type AppSettings } from '../../shared/settings.ts'
import { ChatGPTSignIn, ModelPicker, ProviderSwitch } from './assistant.tsx'
import { graphics } from './gpu.ts'
import { isBeta } from '../../shared/update.ts'
import { CHANGES } from '../../shared/changes.ts'
import { chat, keyName, notify, post, setApp, subscribe, useApp, useFolders, useReference, useUpdate, useView } from './client.ts'
import { OtherApps } from './others.tsx'
import { PluginsPage } from './plugin/ui.tsx'
import { LocalSettings } from './local.tsx'
import { player } from './player.ts'
import { Account, useSound } from './sound.tsx'

const PAGES = [['look', 'Appearance', Palette], ['edit', 'Timeline', SlidersHorizontal], ['video', 'Projects and export', Clapperboard], ['folders', 'Save locations', FolderOpen], ['assistant', 'Assistant', Bot], ['plugins', 'Plugins', Puzzle], ['local', 'Local AI', Cpu], ['apps', 'Other AI apps', Plug], ['sound', 'ElevenLabs', AudioLines], ['updates', 'Updates', Download]] as const
export type SettingsPage = (typeof PAGES)[number][0]
export const openSettings = (page: SettingsPage = 'look') => dispatchEvent(new CustomEvent('settings', { detail: page }))

function Pick<K extends keyof AppSettings>({ k, label, options }: { k: K; label: string; options: [AppSettings[K], string][] }) {
  const s = useApp()
  return <label className="setting"><span>{label}</span><select value={String(s[k])} onChange={e => setApp({ [k]: options.find(o => String(o[0]) === e.target.value)![0] })}>{options.map(([v, name]) => <option key={String(v)} value={String(v)}>{name}</option>)}</select></label>
}
function Toggle({ k, children }: { k: 'snap' | 'follow' | 'reveal' | 'aiImages' | 'tips' | 'updates'; children: ReactNode }) {
  const s = useApp()
  return <label className="setting"><span>{children}</span><input type="checkbox" checked={s[k]} onChange={e => setApp({ [k]: e.target.checked })} /></label>
}

function Folder({ kind, title }: { kind: 'projects' | 'exports'; title: string }) {
  const f = useFolders(), [typed, setTyped] = useState<string | null>(null), [ask, setAsk] = useState<{ path: string | null; n: number } | null>(null), [working, setWorking] = useState(false)
  if (!f) return null
  const go = async (path: string | null, move: boolean) => {
    setAsk(null); setWorking(true)
    try { const { left } = await post<{ left: number }>('/api/folders', { kind, path, move }); setTyped(null); if (left) notify(`${left} ${left === 1 ? 'project was' : 'projects were'} left in the old folder, because one with the same name exists or it could not be copied.`, true); else notify(`${title} will be saved in the new folder.`) }
    catch (e) { notify((e as Error).message, true) }
    setWorking(false)
  }
  const choose = async (path: string | null) => {
    if (path === f[kind]) return setTyped(null)
    const n = kind === 'projects' ? (await fetch('/api/projects').then(r => r.json()).catch(() => [])).length : 0
    if (n) setAsk({ path, n }); else await go(path, false)
  }
  const pick = async () => { if (!f.picker) return setTyped(f[kind]); try { const { path } = await post<{ path: string | null }>('/api/folders/pick', { kind }); if (path) await choose(path) } catch (e) { notify((e as Error).message, true) } }
  return <div className="folder"><h4>{title}</h4>
    {f.missing[kind] && <p className="bad">{f.missing[kind]} could not be found, so the usual folder is being used. Connect its drive and restart Cuelight, or choose another folder.</p>}
    {typed === null ? <p className="path">{f[kind]}</p> : <form onSubmit={e => { e.preventDefault(); void choose(typed) }}><input autoFocus aria-label={`Folder for ${title.toLowerCase()}`} value={typed} onChange={e => setTyped(e.target.value)} /><button className="primary">Use this folder</button><button type="button" onClick={() => setTyped(null)}>Cancel</button></form>}
    {ask ? <div className="asking" role="alert"><p>Move your {ask.n === 1 ? 'project' : `${ask.n} projects`} to the new folder too? If you leave {ask.n === 1 ? 'it, it stays' : 'them, they stay'} in the old folder and won't show in Cuelight until you switch back.</p><div><button className="primary" onClick={() => go(ask.path, true)}>{ask.n === 1 ? 'Move project' : 'Move projects'}</button><button onClick={() => go(ask.path, false)}>Leave {ask.n === 1 ? 'it' : 'them'}</button><button onClick={() => setAsk(null)}>Cancel</button></div></div>
      : typed === null && <div className="acts"><button disabled={working} onClick={pick}>{working ? 'Moving' : 'Change folder'}</button><button onClick={() => post('/api/folders/show', { kind }).catch(e => notify(e.message, true))}><FolderOpen />Show folder</button>{f.custom[kind] && <button disabled={working} onClick={() => choose(null)}>Use the default</button>}</div>}
  </div>
}

const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
function UpdateLog({ current }: { current?: string }) {
  return <div className="updatelog"><h4>Update log</h4>{CHANGES.map((c, i) => <details key={c.version} open={i === 0}>
    <summary>{c.version.replace('-beta.', ' beta ')}{c.version === current && <em>Installed</em>}<time dateTime={c.date}>{day(c.date)}</time></summary>
    {([['New', c.added], ['Fixed', c.fixed], ['Good to know', c.notes]] as const).map(([name, list]) => list && <div key={name}><h5>{name}</h5><ul>{list.map(x => <li key={x}>{x}</li>)}</ul></div>)}
  </details>)}</div>
}
/** Shows whether the fast graphics card is really the one in use. */
function Card() {
  const [card] = useState(graphics)
  return <div className="setting"><span>Graphics card</span><span className={card.real ? 'value' : 'value bad'}>{card.real ? card.name : 'Not in use. Update your graphics driver'}</span></div>
}
function Updates() {
  const s = useApp(), [sure, setSure] = useState(false), u = useUpdate(), go = (what: string) => post('/api/update', { do: what }).catch(e => notify(e.message, true))
  if (!u) return <><p className="hint">Updates are part of the Cuelight app. This copy runs in a browser.</p><UpdateLog /></>
  const busy = u.state === 'checking' || u.state === 'loading'
  return <>
    <div className="setting"><span>Version {u.current}</span>{u.state === 'ready' ? <button className="primary" onClick={() => go('install')}><Download />{u.manual ? 'Install' : 'Restart and install'} {u.version}</button> : <button disabled={busy} onClick={() => go('check')}>{u.state === 'checking' ? 'Checking' : u.state === 'loading' ? `Downloading ${u.version}, ${u.percent}%` : 'Check for updates'}</button>}</div>
    {u.state === 'latest' && <p className="hint" role="status">You have the latest version.</p>}
    {u.state === 'failed' && <p className="bad" role="alert">{u.detail}</p>}
    {u.state === 'ready' && u.manual && <p className="hint">Cuelight closes and the installer opens. Drag Cuelight into Applications and choose Replace. Your projects and settings stay.</p>}
    <Toggle k="updates">Download updates automatically</Toggle>
    <label className="setting"><span>Beta channel</span><input type="checkbox" checked={s.betas ?? isBeta(u.current)} onChange={e => setApp(e.target.checked ? { betas: true, updates: true } : { betas: false })} /></label>
    <p className="hint">Finds and downloads beta versions automatically. They have new features first, and may have more bugs.</p>
    {isBeta(u.current) && !(u.back && u.state !== 'idle' && u.state !== 'failed') && (sure
      ? <div className="goback" role="alertdialog" aria-label="Go back to the stable version"><p>Older versions can't open projects you have opened in this beta. Those projects stay on your computer, and open again once you have a newer version. This also turns off the beta channel.</p>
        <div><button onClick={() => setSure(false)}>Cancel</button><button className="primary" disabled={busy} onClick={() => { setSure(false); void go('back') }}>Download the stable version</button></div></div>
      : <div className="setting"><span>You are using a beta</span><button disabled={busy} onClick={() => setSure(true)}>Go back to the latest stable version</button></div>)}
    <UpdateLog current={u.current} />
  </>
}

function ReferenceVideos() {
  const s = useReference(), app = useApp(), [sure, setSure] = useState(false), go = (what: string) => post(`/api/reference/${what}`).catch(e => notify((e as Error).message, true))
  return <><h4>Reference videos</h4>
    <p className="hint">Paste a link to a video in the chat and the assistant can study its pacing, cuts, text and sound. This uses yt-dlp, a free program. Cuelight gets it from its own GitHub page the first time you need it. Only download videos you're allowed to.</p>
    <div className="setting model"><span>yt-dlp{s.version && <small>Version {s.version}. It updates itself</small>}</span>{s.version ? sure ? <><button onClick={() => setSure(false)}>Cancel</button><button className="danger" onClick={() => { setSure(false); void go('remove') }}>Delete</button></> : <button className="icon" aria-label="Delete yt-dlp" title="Delete yt-dlp and the videos it downloaded" onClick={() => setSure(true)}><Trash2 /></button>
      : <button className="primary" disabled={s.percent !== null} onClick={() => go('get')}><Download />{s.percent !== null ? `Downloading, ${s.percent}%` : 'Download now, about 40 MB'}</button>}</div>
    <label className="setting"><span>Let the assistants study videos from links</span><input type="checkbox" checked={app.references} onChange={e => setApp({ references: e.target.checked })} /></label>
    <p className="hint">The latest 12 videos are kept for studying, apart from your projects.</p></>
}

export function SettingsDialog({ page, setPage, close }: { page: SettingsPage; setPage: (p: SettingsPage) => void; close: () => void }) {
  const s = useApp(), talk = useSyncExternalStore(subscribe, chat), sound = useSound(), said = useView()?.notice, ref = useRef<HTMLDialogElement>(null), [length, setLength] = useState(String(s.length)), custom = !ACCENTS.includes(s.accent)
  useEffect(() => { player.pause(); ref.current!.showModal() }, [])
  return <dialog ref={ref} className="settings" onClose={close} onClick={e => { if (e.target === ref.current) ref.current!.close() }}><div className="split">
    <nav aria-label="Settings"><h2>Settings</h2>{PAGES.map(([id, name, Icon]) => <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}><Icon />{name}</button>)}</nav>
    <section><header><h3>{PAGES.find(p => p[0] === page)![1]}</h3><button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
      {page === 'look' && <>
        <div className="themes" role="radiogroup" aria-label="Theme">{Object.entries(THEMES).map(([id, name]) => <label key={id} className={s.theme === id ? 'on' : ''}><input type="radio" name="theme" checked={s.theme === id} onChange={() => setApp({ theme: id as AppSettings['theme'] })} />
          <span className="look"><span className="mini" data-theme={id === 'system' ? 'graphite' : id}><i /><i /><i /><b /></span>{id === 'system' && <span className="mini half" data-theme="light"><i /><i /><i /><b /></span>}</span>{name}</label>)}</div>
        {s.theme === 'system' && <p className="hint">Graphite when your computer is in dark mode, Light when it isn't.</p>}
        <div className="setting"><span>Accent color</span><div className="accents" role="radiogroup" aria-label="Accent color">{ACCENTS.map(c => <button key={c} role="radio" aria-checked={s.accent === c} aria-label={c} style={{ background: c }} onClick={() => setApp({ accent: c })}>{s.accent === c && <Check />}</button>)}
          <label className={custom ? 'own on' : 'own'} title="Choose your own color" style={custom ? { background: s.accent } : undefined}><input type="color" aria-label="Choose your own color" value={s.accent} onChange={e => setApp({ accent: e.target.value })} /></label></div></div>
      </>}
      {page === 'edit' && <>
        <Toggle k="snap">Snap to the playhead, sections and other clips</Toggle>
        <Toggle k="follow">Scroll along while playing</Toggle>
        <div className="setting"><span>Panel layout</span><button onClick={() => arrange('edit')}>Reset</button></div>
        <p className="hint">Drag a panel by its name to move it, or its edge to resize it. Hold {keyName('')}{keyName('').endsWith('+') ? ' ' : ' and '}scroll to zoom. Hold Alt while dragging to ignore snapping once.</p>
      </>}
      {page === 'video' && <>
        <h4>New projects</h4>
        <Pick k="size" label="Shape" options={Object.entries(SIZES) as [AppSettings['size'], string][]} />
        <Pick k="quality" label="Quality" options={([1080, 1440, 2160] as const).map(q => [q, QUALITIES[q]])} />
        <Pick k="fps" label="Frame rate" options={[24, 25, 30, 50, 60].map(f => [f as AppSettings['fps'], `${f} fps`])} />
        <label className="setting"><span>Length in seconds</span><input type="number" min={1} max={7200} value={length} onChange={e => setLength(e.target.value)} onBlur={() => { const n = +length; if (n >= 1 && n <= 7200) setApp({ length: n }); else setLength(String(s.length)) }} /></label>
        <Pick k="style" label="Window style" options={[['mac', 'Mac'], ['windows', 'Windows']]} />
        <h4>Export</h4>
        <Card />
        <Pick k="exportFormat" label="Format" options={[['mp4', 'MP4, for sharing'], ['prores', 'ProRes, for editing apps']]} />
        <Pick k="exportHeight" label="Quality" options={[[0, 'Same as the project'], [720, '720p'], [1080, '1080p'], [1440, '2K (1440p)'], [2160, '4K (2160p)']]} />
        <Toggle k="reveal">Open the folder when an export finishes</Toggle>
      </>}
      {page === 'folders' && <><Folder kind="projects" title="Projects" /><Folder kind="exports" title="Exported videos" /></>}
      {page === 'assistant' && <>
        <div className="setting"><span>Edit with</span><ProviderSwitch /></div>
        {talk && talk.account === 'plan' && talk.provider !== 'other' && talk.provider !== 'local' && <div className="setting picks"><span>Model and thinking</span><div><ModelPicker s={talk} /></div></div>}
        <p className="hint">Larger models and higher thinking levels use up your plan faster. Each model remembers its own level.</p>
        <label className="setting"><span>When my Claude plan's usage runs out</span><select value={s.claudeCredits ? 'go' : 'pause'} onChange={e => setApp({ claudeCredits: e.target.value === 'go' })}><option value="pause">Pause</option><option value="go">Continue with usage credits</option></select></label>
        <p className="hint">{talk?.provider === 'claude' && typeof talk.usage?.credits === 'boolean' ? talk.usage.credits ? 'Usage credits are on in your Claude account. ' : 'Usage credits are off in your Claude account, so Claude never pauses early and stops when your plan is used up. ' : 'With usage credits off in your Claude account, Claude never pauses early and stops when your plan is used up. '}Credits cost money. Turn them on or off, or set a spending limit, in claude.ai under Settings &gt; Usage.</p>
        <Toggle k="tips">Show suggestions in an empty chat</Toggle>
        <h4>ChatGPT account</h4><div className="gate"><ChatGPTSignIn /></div>
        <Toggle k="aiImages">Let the assistant generate images with ChatGPT</Toggle>
        <p className="hint">It draws with code first, and only generates an image when a scene needs one or you ask.</p>
        <ReferenceVideos />
      </>}
      {page === 'plugins' && <PluginsPage />}
      {page === 'local' && <LocalSettings />}
      {page === 'apps' && <OtherApps />}
      {page === 'updates' && <Updates />}
      {page === 'sound' && sound && <Account s={sound} key={sound.account} />}
      {said && <p className={said.bad ? 'bad' : 'hint'} role="status">{said.text}</p>}
    </section></div></dialog>
}
