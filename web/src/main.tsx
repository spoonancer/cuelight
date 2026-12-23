import { film } from './film.ts'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/instrument-sans'
import 'dockview-react/dist/styles/dockview.css'
import './style.css'
import { Bot, Download, Camera, Expand, FolderOpen, Maximize2, Minimize2, MonitorDot, Plus, ImagePlus, LayoutGrid, Settings as Gear, Pause, Play, Redo2, SkipBack, Sparkles, Trash2, Undo2, Upload, Volume1, Volume2, VolumeX, X, Menu, BookmarkPlus, Box, Command, Palette, Puzzle, RectangleHorizontal, CircleAlert, Check } from 'lucide-react'
import { addLayer, appSettings, connect, current, dismiss, duplicatePicked, edit, importFiles, keyName, notify, placeAsset, post, redo, removePicked, select, selectAll, setRange, setTool, setView, subscribe, undo, useUpdate, useView } from './client.ts'
import { assetUses } from '../../shared/edits.ts'
import type { Asset } from '../../shared/schema.ts'
import { loadFonts, mediaUrl, player, useMuted, usePlaying, useVolume, useSpeed } from './player.ts'
import { Stage, STARTERS } from './stage.tsx'
import { clock, ICONS, split, Timeline } from './timeline.tsx'
import { addCamera, Inspector } from './inspector.tsx'
import { openProjects, ProjectBrowser } from './projects.tsx'
import { openSettings, SettingsDialog, type SettingsPage } from './settings.tsx'
import { PluginButtons } from './plugin/ui.tsx'
import { onShowPanel } from './plugin/host.ts'
import { ImportFromProject } from './borrow.tsx'
import { ImageDialog, openImage } from './image.tsx'
import { PreviewDialog } from './preview.tsx'
import { command, openRecorder, RecordDialog, RecorderBar } from './recorder.tsx'
import { AssistantPanel } from './assistant.tsx'
import { CaptionsButton, LocalJob } from './local.tsx'
import { definePanels, enlarge, isFilled, LayoutMenu, onKeys, popouts, showPanel, togglePanel, unfill, usePanels, useWindow, Workspace } from './workspace.tsx'
import { Transcript } from './transcript.tsx'
import { StylesDialog } from './looks.tsx'
import { CommandPalette, openPalette } from './palette.tsx'
import type { Finding } from '../../shared/check.ts'
import { SoundButtons, SoundDialog, type SoundTab, useSound } from './sound.tsx'

const NAMES: Record<string, string> = { text: 'Text', terminal: 'Terminal', browser: 'Browser', chat: 'Chat', code: 'Code', notification: 'Alert', shape: 'Shape', cursor: 'Mouse', adjust: 'Adjust', stage: '3D scene' }

function Library() {
  const { project: p, selected, busy } = useView()!
  const take = async (files: File[]) => { const got = await importFiles(files); if (got.length) notify(got.length === 1 ? `Imported ${got[0].name}. Press + beside it to add it at the playhead, or drag it onto the timeline.` : `Imported ${got.length} files.`) }
  const [doomed, setDoomed] = useState<string | null>(null), [shown, setShown] = useState<string | null>(null), [menu, setMenu] = useState(false), [from, setFrom] = useState(false), picker = useRef<HTMLInputElement>(null)
  const kept = useSound()
  const remove = (a: Asset) => void edit([{ op: 'remove_asset', id: a.id }], `Delete ${a.name}`).then(() => { if (!current()?.project.assets.some(x => x.id === a.id)) notify(`Deleted ${a.name}. ${keyName('Z')} brings it back.`) })
  return <aside className="library" aria-label="Add">
    <h2>Add at the playhead</h2>
    <div className="kinds">
      {Object.keys(NAMES).map(k => { const Icon = ICONS[k as keyof typeof ICONS]; return <button key={k} onClick={() => addLayer({ x: p.settings.width / 2, y: p.settings.height / 2, ...STARTERS[k] }, player.time)}><Icon />{NAMES[k]}</button> })}
      <button onClick={() => addCamera(p, selected)}><Camera />Camera</button>
    </div>
    <SoundButtons /><div className="kinds two solo"><button onClick={openRecorder} title="Record a window or the whole screen"><MonitorDot />Record screen</button><CaptionsButton /></div><LocalJob />
    <PluginButtons />
    <div className="fileshead"><h2>Files</h2></div><div className="kinds two files2"><button onClick={openImage} title="Make a picture with your ChatGPT plan"><ImagePlus />Create</button><div className="menu" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false) }} onKeyDown={e => { if (e.key === 'Escape' && menu) { e.stopPropagation(); setMenu(false) } }}>
        <button aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu(!menu)}><Upload />Import</button>
        {menu && <div role="menu"><button role="menuitem" autoFocus onClick={() => { setMenu(false); picker.current!.click() }}><Upload />From this computer</button><button role="menuitem" onClick={() => { setMenu(false); setFrom(true) }}><FolderOpen />From another project</button></div>}
        <input ref={picker} type="file" multiple hidden accept="image/*,audio/*,video/*,.mkv,.glb,.cube" onChange={e => { void take([...e.target.files ?? []]); e.target.value = '' }} /></div></div>
    {from && <ImportFromProject close={() => setFrom(false)} />}
    {busy && <p className="hint" role="status">{busy}</p>}
    {!p.assets.length && !busy && <p className="hint">Drop videos, pictures or sounds anywhere in this window.</p>}
    <div className="files">{p.assets.map(a => <div className="file" key={a.id}>
      <button title={`${a.name}\nClick to preview. Drag it onto the timeline to use it.`} draggable onDragStart={e => { e.dataTransfer.setData('application/x-cuelight-file', a.id); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => setShown(a.id)}>
        {a.kind === 'audio' || a.kind === 'lut' || a.kind === 'model' ? <span className="thumb">{a.kind === 'audio' ? <Volume2 /> : a.kind === 'lut' ? <Palette /> : <Box />}</span> : <img className="thumb" alt="" loading="lazy" src={mediaUrl(a.kind === 'video' ? `${a.id}.poster.png` : a.file)} onError={e => { e.currentTarget.style.visibility = 'hidden' }} />}
        <span className="label"><span>{a.name}</span>{a.duration && <small>{clock(a.duration)}</small>}</span></button>
      <button className="icon plus" aria-label={a.kind === 'lut' ? `Use ${a.name}` : `Add ${a.name} at the playhead`} title={a.kind === 'lut' ? 'Use these colors on the selected layer, or on the whole video' : 'Add at the playhead'} onClick={() => placeAsset(a, player.time)}><Plus /></button>
      {a.kind === 'audio' && !kept?.library.some(s => s.id === a.library) && <button className="icon" aria-label={`Save ${a.name} to the sound library`} title="Save to the sound library, to use in other videos" onClick={() => post('/api/sound/save', { assetId: a.id }).then(() => notify(`Saved ${a.name} to your sound library.`)).catch(e => notify(e.message, true))}><BookmarkPlus /></button>}
      <button className="icon" aria-label={`Delete ${a.name}`} title="Delete this file" onClick={() => { const u = assetUses(p, a.id); if (u.clips || u.inside) setDoomed(a.id); else remove(a) }}><Trash2 /></button></div>)}</div>
    {shown && <PreviewDialog id={shown} show={setShown} close={() => setShown(null)} />}
    {doomed && <DeleteFile id={doomed} remove={remove} close={() => setDoomed(null)} />}
  </aside>
}

function DeleteFile({ id, remove, close }: { id: string; remove: (a: Asset) => void; close: () => void }) {
  const { project: p } = useView()!, ref = useRef<HTMLDialogElement>(null), a = p.assets.find(a => a.id === id), u = assetUses(p, id)
  useEffect(() => { player.pause(); ref.current!.showModal() }, [])
  return <dialog ref={ref} className="ask" onClose={close}><div className="sheet"><h2>Delete {a?.name}?</h2>
    <p>{[u.clips && `This also removes ${u.clips === 1 ? 'the clip that uses' : `the ${u.clips} clips that use`} it on the timeline.`, u.inside && 'It will disappear from the wallpaper or browser window showing it.'].filter(Boolean).join(' ')} The original file on your computer is not touched.</p>
    <footer><button autoFocus onClick={() => ref.current!.close()}>Cancel</button><button className="danger" onClick={() => { ref.current!.close(); if (a) remove(a) }}>Delete file</button></footer></div></dialog>
}

/** The player, in whichever window it is. */
let screenOf: HTMLElement | null = null
const fullscreen = () => { const m = screenOf, d = m?.ownerDocument; if (!m || !d) return; if (d.fullscreenElement) void d.exitFullscreen(); else void m.requestFullscreen().catch(() => notify('Full screen is not available here.', true)) }
const skip = (s: number) => player.seek(player.time + s)
/** A round arrow with the number of seconds in it. */
function Skip({ by }: { by: number }) {
  const s = Math.abs(by), what = `Skip ${by < 0 ? 'back' : 'ahead'} ${s} seconds`
  return <button className="icon skip" aria-label={what} title={what} onClick={() => skip(by)}><svg viewBox="0 0 24 24" aria-hidden><g transform={by > 0 ? 'matrix(-1 0 0 1 24 0)' : undefined}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></g><text x="12" y="15.4">{s}</text></svg></button>
}
function Transport() {
  const { project: p, big, safe } = useView()!, [full, setFull] = useState(false), slide = useRef<HTMLInputElement>(null), bar = useRef<HTMLDivElement>(null), playing = usePlaying(), speed = useSpeed(), muted = useMuted(), loud = useVolume(), time = useRef<HTMLSpanElement>(null), here = useWindow(), own = here !== window, seek = big || full || own
  useEffect(() => { const f = () => { time.current!.textContent = clock(player.time); if (slide.current) slide.current.value = String(player.time) }; f(); return player.on(f) }, [seek])
  useEffect(() => { const f = () => setFull(!!here.document.fullscreenElement); f(); here.document.addEventListener('fullscreenchange', f); return () => here.document.removeEventListener('fullscreenchange', f) }, [here])
  // In full screen the controls step aside while nothing is being touched.
  useEffect(() => {
    const el = bar.current!.closest('main')!; screenOf = el; el.classList.remove('idle')
    if (!full) return
    let t = 0; const wake = () => { el.classList.remove('idle'); clearTimeout(t); t = window.setTimeout(() => { if (player.playing) el.classList.add('idle') }, 2200) }
    wake(); el.addEventListener('pointermove', wake); el.addEventListener('pointerdown', wake)
    return () => { clearTimeout(t); el.removeEventListener('pointermove', wake); el.removeEventListener('pointerdown', wake); el.classList.remove('idle') }
  }, [full])
  return <div className="transport" ref={bar}>
    {seek && <input ref={slide} type="range" className="seek" aria-label="Playhead" min={0} max={p.settings.duration} step={0.01} defaultValue={player.time} onChange={e => player.seek(+e.target.value)} />}
    <button className="icon" aria-label="Go to the start" title="Go to the start (Home)" onClick={() => player.seek(0)}><SkipBack /></button>
    <Skip by={-10} /><Skip by={-5} />
    <button className="play" onClick={() => player.toggle()} title="Space. J, K and L play backward, stop and play forward">{playing ? <Pause /> : <Play />}{playing ? speed === 1 ? 'Pause' : `${speed < 0 ? 'Back ' : ''}${Math.abs(speed)}×` : 'Play'}</button>
    <Skip by={5} /><Skip by={10} />
    <div className="loud"><button className="icon" aria-label={muted ? 'Turn sound on' : 'Turn sound off'} title={muted ? 'Turn sound on' : 'Turn sound off'} onClick={() => player.mute()}>{muted ? <VolumeX /> : loud < 0.5 ? <Volume1 /> : <Volume2 />}</button>
      <span><span><input type="range" aria-label="Volume" min={0} max={1} step={0.01} value={loud} style={{ '--v': loud } as CSSProperties} onChange={e => player.setVolume(+e.target.value)} /></span></span></div>
    <span className="time"><span ref={time}>0:00.00</span><small>{clock(p.settings.duration)}</small></span>
    <button className="icon" aria-label="Safe areas" aria-pressed={safe} title="Show the area that phone apps and televisions leave free. It is not exported" onClick={() => setView({ safe: !safe })}><RectangleHorizontal /></button>
    {!full && !own && <button className="icon" aria-label={big ? 'Make the player smaller' : 'Enlarge the player'} title={big ? 'Back to the editor (Escape)' : 'Enlarge the player'} onClick={() => enlarge(!big)}>{big ? <Minimize2 /> : <Maximize2 />}</button>}
    <button className="icon" aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen (Escape)' : 'Full screen (F)'} onClick={fullscreen}>{full ? <Minimize2 /> : <Expand />}</button>
  </div>
}

function ExportDialog({ close }: { close: () => void }) {
  const { project: p, exporting: x, range } = useView()!, ref = useRef<HTMLDialogElement>(null), s = p.settings
  const [o, set] = useState({ quality: appSettings().exportHeight || s.quality, format: appSettings().exportFormat as string, transparent: false, from: range?.from ?? 0, to: range?.to ?? s.duration, encoder: '' }), [list, setList] = useState<{ id: string; label: string }[]>([])
  useEffect(() => { ref.current!.showModal(); fetch('/api/encoders').then(r => r.json()).then(setList).catch(() => {}) }, [])
  const [found, setFound] = useState<Finding[] | null>(null)
  useEffect(() => { let on = true; const t = setTimeout(() => void post<Finding[]>('/api/check', { from: o.from, to: o.to }).then(f => { if (on) setFound(f) }).catch(() => { if (on) setFound([]) }), 250); return () => { on = false; clearTimeout(t) } }, [p, o.from, o.to])
  const show = (f: Finding) => { if (f.at !== undefined) player.seek(Math.min(s.duration - 0.05, f.at + 0.05)); if (f.id) select(f.id); ref.current!.close() }
  const running = x.status === 'running', pct = x.total ? Math.round(x.done / x.total * 100) : 0
  const name = x.file.split(/[\\/]/).at(-1) ?? ''
  const sizes = [...new Set([720, 1080, 1440, 2160, s.quality])].sort((a, b) => a - b), short = Math.min(s.width, s.height), px = (n: number, q: number) => Math.round(n * q / short / 2) * 2
  const names: Record<number, string> = { 720: '720p', 1080: '1080p', 1440: '2K', 2160: '4K' }
  return <dialog ref={ref} onClose={close} onClick={e => { if (e.target === ref.current) ref.current!.close() }}><div className="sheet">
    <header><h2>Export video</h2><button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
    <fieldset disabled={running}>
      <label className="field"><span>Format</span><select value={o.format} onChange={e => set({ ...o, format: e.target.value })}><option value="mp4">MP4, for sharing</option><option value="prores">ProRes, for editing apps</option></select></label>
      <label className="field"><span>Quality</span><select value={o.quality} onChange={e => set({ ...o, quality: +e.target.value })}>{sizes.map(q => <option key={q} value={q}>{names[q] ? `${names[q]}, ` : ''}{px(s.width, q)} × {px(s.height, q)}</option>)}</select></label>
      <label className="field"><span>From (s)</span><input type="number" min={0} max={s.duration} step={0.1} value={o.from} onChange={e => set({ ...o, from: +e.target.value })} /></label>
      <label className="field"><span>To (s)</span><input type="number" min={0} max={s.duration} step={0.1} value={o.to} onChange={e => set({ ...o, to: +e.target.value })} /></label>
      {o.format === 'mp4' ? <label className="field wide"><span>Encoder</span><select value={o.encoder} onChange={e => set({ ...o, encoder: e.target.value })}>{list.length ? list.map((e, i) => <option key={e.id} value={i ? e.id : ''}>{e.label}{i ? '' : ' (fastest here)'}</option>) : <option value="">Checking this computer</option>}</select></label>
        : <label className="check"><input type="checkbox" checked={o.transparent} onChange={e => set({ ...o, transparent: e.target.checked })} />Leave out the wallpaper</label>}
    </fieldset>
    {!running && x.status !== 'done' && (found === null ? <p className="hint working" role="status">Checking the video</p> : !found.length ? <p className="fine" role="status"><Check />Nothing looks wrong.</p>
      : <div className="found" role="status"><h3>Worth a look first</h3><ul>{found.map((f, i) => <li key={i} className={f.level}><CircleAlert /><span>{f.text}</span>{(f.id || f.at !== undefined) && <button onClick={() => show(f)}>Show</button>}</li>)}</ul></div>)}
    {running && <div className="progress" role="status"><progress value={x.done} max={x.total} /><span>{pct}% with {x.encoder}</span></div>}
    {x.status === 'failed' && <p className="bad" role="alert">{x.error}</p>}
    {x.status === 'done' && <div className="done" role="status"><video controls src={`/exports/${encodeURIComponent(name)}`} hidden={!name.endsWith('.mp4')} /><p>Exported {name} in {x.seconds.toFixed(1)} seconds with {x.encoder}.</p></div>}
    <footer>{x.status === 'done' && <button onClick={() => post('/api/export/reveal')}><FolderOpen />Open folder</button>}
      {running ? <button onClick={() => post('/api/export/cancel')}>Cancel export</button> : <button className="primary" onClick={() => post('/api/export', { ...o, encoder: o.encoder || undefined }).catch(e => notify(e.message, true))}>Export video</button>}</footer>
  </div></dialog>
}

function App() {
  const still = useRef(false), v = useView(), [exportOpen, setExport] = useState(false), [drop, setDrop] = useState(false), [soundTab, setSoundTab] = useState<SoundTab | null>(null), [settings, setSettings] = useState<SettingsPage | null>(null), [browse, setBrowse] = useState(false), [drawing, setDrawing] = useState(false), [recording, setRecording] = useState(false), [styling, setStyling] = useState(false), [finding, setFinding] = useState(false), panels = usePanels()
  // These open in the main window, which may be behind the one that was clicked.
  useEffect(() => { const f = () => { if (popouts().length) window.focus() }, all = ['record', 'image', 'sound', 'settings', 'projects', 'styles', 'palette']; all.forEach(n => addEventListener(n, f)); return () => all.forEach(n => removeEventListener(n, f)) }, [])
  useEffect(() => { const f = (e: Event) => setSoundTab((e as CustomEvent).detail), g = (e: Event) => { setSoundTab(null); setExport(false); setBrowse(false); setSettings((e as CustomEvent).detail) }, h = () => { setSettings(null); setExport(false); setSoundTab(null); setBrowse(true) }, i = () => setDrawing(true), j = () => { setSettings(null); setBrowse(false); setSoundTab(null); setRecording(true) }; addEventListener('record', j); addEventListener('image', i); addEventListener('sound', f); addEventListener('settings', g); addEventListener('projects', h); return () => { removeEventListener('sound', f); removeEventListener('settings', g); removeEventListener('projects', h); removeEventListener('image', i); removeEventListener('record', j) } }, [])
  useEffect(() => { const f = () => setStyling(true), g = () => { if (!document.querySelector('dialog[open]')) setFinding(true) }; addEventListener('styles', f); addEventListener('palette', g); return () => { removeEventListener('styles', f); removeEventListener('palette', g) } }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement, v = current(), mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
      if (mod && k === ',') { e.preventDefault(); return openSettings() }
      if (mod && k === 'o') { e.preventDefault(); return openProjects() }
      if (mod && k === 'k') { e.preventDefault(); return openPalette() }
      if (!v || el.closest('input:not([type=checkbox],[type=range]),textarea,select,dialog')) return
      // A slider keeps the keys that move it. Everything else still works after one has been touched.
      if (el.closest('[type=range]') && /^(arrow|home|end|page)/.test(k)) return
      const go = (f: () => void) => { e.preventDefault(); f() }
      if (mod && k === 'z') return go(() => void (e.shiftKey ? redo() : undo()))
      if (mod && k === 'y') return go(() => void redo())
      if (mod && k === 'd') return go(duplicatePicked)
      if (mod && k === 'a') return go(() => selectAll([...v.project.camera, ...v.project.layers, ...v.project.audio].map(x => x.id)))
      if (mod && k === 'j') return go(() => togglePanel('assistant'))
      if (mod || e.altKey) return
      if (k === ' ') return go(() => player.toggle())
      if (k === 'k') { if (!e.repeat) { still.current = true; player.pause() } return e.preventDefault() }
      // Holding K turns the other two into single frames.
      if (k === 'j' || k === 'l') return go(() => { const way = k === 'j' ? -1 : 1; if (still.current) player.step(way); else if (!e.repeat) player.shuttle(way) })
      if (k === 'arrowleft' || k === 'arrowright') return go(() => player.step((k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 10 : 1)))
      if (k === 'home') return go(() => player.seek(0))
      if (k === 'end') return go(() => player.seek(v.project.settings.duration))
      if (k === 's' || k === 'c') return go(split)
      if (k === 'i') return go(() => setRange('from', player.time))
      if (k === 'o') return go(() => setRange('to', player.time))
      if (k === 'x') return go(() => setRange(null))
      if (k === 'm') return go(() => void edit([{ op: 'add_marker', marker: { at: Math.round(player.time * 100) / 100, name: 'Section' } }], 'Add section'))
      if (k === 'f') return go(fullscreen)
      if (k === 'escape') return v.tool ? setTool(null) : isFilled() ? unfill() : select(null)
      if ((k === 'delete' || k === 'backspace') && v.picks.length) return go(() => removePicked(e.shiftKey))
    }
    // A clicked button would otherwise also be pressed by Space.
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'k') still.current = false; if (e.key === ' ' && (e.target as HTMLElement).closest('button')) e.preventDefault() }
    const away = () => { still.current = false }
    // The same keys work in every window of the editor.
    const listen = (w: Window) => { w.addEventListener('keydown', key); w.addEventListener('keyup', up); w.addEventListener('blur', away); return () => { w.removeEventListener('keydown', key); w.removeEventListener('keyup', up); w.removeEventListener('blur', away) } }
    onKeys(listen); return listen(window)
  }, [])
  const update = useUpdate()
  if (!v) return <p className="boot">Connecting to Cuelight</p>
  const last = v.log.at(-1)
  const notice = v.notice && <div className={v.notice.bad ? 'notice bad' : 'notice'} role={v.notice.bad ? 'alert' : 'status'}>{v.notice.text}<button className="icon" aria-label="Dismiss" onClick={dismiss}><X /></button></div>
  return <div className="app" onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrop(true) } }} onDragLeave={e => { if (!e.relatedTarget) setDrop(false) }}
    onDrop={async e => { e.preventDefault(); setDrop(false); const at = player.time; for (const a of await importFiles([...e.dataTransfer.files])) await placeAsset(a, at) }}>
    <header className="top">
      {ownBar && <button className="icon" aria-label="Menu" title="Menu" onClick={() => post('/api/menu').catch(() => {})}><Menu /></button>}
      <strong><i />Cuelight</strong><button className="project" title={`All projects (${keyName('O')})`} onClick={openProjects}><LayoutGrid /><span>{v.project.settings.name}</span></button>
      <button className="icon" aria-label="Undo" title={`Undo ${last?.group && v.log.at(-2)?.group === last.group ? "everything from the assistant's last reply" : last?.label ?? ''} (${keyName('Z')})`} disabled={!v.canUndo} onClick={undo}><Undo2 /></button>
      <button className="icon" aria-label="Redo" title={`Redo (${isRedo})`} disabled={!v.canRedo} onClick={redo}><Redo2 /></button>
      <span className="last" role="status">{last?.source === 'claude' && <Sparkles />}{last ? `${last.source === 'claude' ? 'Assistant: ' : ''}${last.label}` : ''}</span>
      <span className={v.connected && !v.saveError ? 'saved' : 'saved bad'}>{!v.connected ? 'Server stopped. Reconnecting' : v.saveError || 'Saved'}</span>
      {update?.state === 'ready' && <button className="fresh" title={`Version ${update.version} is ready to install`} onClick={() => openSettings('updates')}><Download />Update</button>}
      <button className="icon" aria-label="Find a command" title={`Find any command (${keyName('K')})`} onClick={openPalette}><Command /></button>
      <button className="icon" aria-label="Plugins" title="Plugins" onClick={() => openSettings('plugins')}><Puzzle /></button>
      <LayoutMenu />
      <button aria-pressed={panels.active.includes('assistant')} title={`Show or hide the assistant (${keyName('J')})`} onClick={() => togglePanel('assistant')}><Bot />Assistant</button>
      <button className="icon" aria-label="Settings" title={`Settings (${keyName(',')})`} onClick={() => openSettings()}><Gear /></button>
      <button className="primary" onClick={() => { player.pause(); setExport(true) }}>{v.exporting.status === 'running' ? `Exporting ${Math.round(v.exporting.done / v.exporting.total * 100)}%` : 'Export'}</button>
    </header>
    <Workspace />
    {drop && <div className="drop">Drop to add at the playhead</div>}
    {notice}{notice && panels.windows.map((w, i) => createPortal(notice, w.document.body, `notice${i}`))}
    {recording && <RecordDialog close={() => setRecording(false)} />}
    {drawing && <ImageDialog close={() => setDrawing(false)} />}
    {browse && <ProjectBrowser close={() => setBrowse(false)} />}
    {settings && <SettingsDialog page={settings} setPage={setSettings} close={() => setSettings(null)} />}
    {soundTab && <SoundDialog tab={soundTab} setTab={setSoundTab} close={() => setSoundTab(null)} />}
    {styling && <StylesDialog close={() => setStyling(false)} />}
    {finding && <CommandPalette close={() => setFinding(false)} exportVideo={() => { player.pause(); setExport(true) }} fullscreen={fullscreen} />}
    {exportOpen && <ExportDialog close={() => setExport(false)} />}
  </div>
}
onShowPanel(showPanel)
definePanels({ media: () => <Library />, player: () => <main><Stage /><Transport /></main>, inspector: () => <Inspector />, timeline: () => <Timeline />, assistant: () => <AssistantPanel />, transcript: () => <Transcript /> })
/** On Windows the app draws its own title bar. Windows only adds its three buttons, in the app's colors. */
const ownBar = !!(navigator as { windowControlsOverlay?: { visible: boolean } }).windowControlsOverlay?.visible
if (ownBar) document.documentElement.dataset.bar = 'own'
const isRedo = keyName('Shift+Z')

const root = createRoot(document.getElementById('root')!)
if (location.hash === '#bar') root.render(<RecorderBar />)
else if (location.hash.startsWith('#film=')) void film(location.hash.slice(6)).catch(() => {})
else { root.render(<p className="boot">Loading fonts</p>); loadFonts().catch(() => notify('Some fonts did not load, so text may look different in the export.', true)).finally(() => { connect(); root.render(<App />) }) }
Object.assign(window, { cuelight: { player, current, subscribe, undo, redo, openSettings, openProjects, record: openRecorder, recording: command } })
