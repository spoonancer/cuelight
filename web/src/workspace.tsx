import { Component, createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { DockviewReact, type DockviewApi, type IDockviewHeaderActionsProps, type IDockviewPanelHeaderProps, type IDockviewPanelProps, type SerializedDockview } from 'dockview-react'
import { Bot, Check, Clapperboard, Ellipsis, FolderOpen, GalleryVerticalEnd, LayoutPanelLeft, Maximize2, TextSelect, Minimize2, MonitorPlay, PanelLeftClose, PictureInPicture2, Puzzle, SlidersHorizontal, SquareArrowOutUpRight, SquareArrowDownLeft, Trash2, X } from 'lucide-react'
import { build, PANEL_INFO, PRESETS, sound, type PanelId, type Preset } from '../../shared/layout.ts'
import { panelOf, usePlugins, working } from './plugin/host.ts'
import { PluginPanel } from './plugin/panel.tsx'
import { appSettings, plugins, enlarge as setBig, mirrorLook, notify, setApp, useApp } from './client.ts'
import { loadFonts } from './player.ts'

/** Every area of the editor is one of these. Any of them can be moved, resized, stacked, floated or put in a window of its own. */
export const PANELS: Record<PanelId, { title: string; Icon: typeof Bot; wide: number; tall: number; window: [number, number] }> = {
  media: { title: PANEL_INFO.media.title, Icon: FolderOpen, wide: 240, tall: 300, window: [340, 720] },
  player: { title: PANEL_INFO.player.title, Icon: MonitorPlay, wide: 800, tall: 520, window: [1100, 700] },
  inspector: { title: PANEL_INFO.inspector.title, Icon: SlidersHorizontal, wide: 288, tall: 360, window: [380, 760] },
  timeline: { title: PANEL_INFO.timeline.title, Icon: GalleryVerticalEnd, wide: 900, tall: 340, window: [1200, 460] },
  assistant: { title: PANEL_INFO.assistant.title, Icon: Bot, wide: 320, tall: 420, window: [420, 780] },
  transcript: { title: PANEL_INFO.transcript.title, Icon: TextSelect, wide: 290, tall: 360, window: [460, 760] },
}
const IDS = Object.keys(PANELS) as PanelId[]
/** One of the editor's own panels, or one of a plugin: `plugin:<plugin>/<panel>`. */
export type AnyPanel = PanelId | (string & {})
export function infoOf(id: AnyPanel): { title: string; Icon: typeof Bot; wide: number; tall: number; window: [number, number]; w: number; h: number } {
  if (Object.hasOwn(PANELS, id)) return { ...PANELS[id as PanelId], w: PANEL_INFO[id as PanelId].w, h: PANEL_INFO[id as PanelId].h }
  const p = panelOf(plugins(), id)?.panel
  return { title: p?.name ?? 'Plugin', Icon: Puzzle, wide: p?.width ?? 320, tall: p?.height ?? 480, window: [p?.width ?? 360, p?.height ?? 600], w: Math.min(p?.width ?? 200, 220), h: 146 }
}

let api: DockviewApi | null = null, loading = false, timer = 0
const watchers = new Set<() => void>()
let shown = { ids: [] as string[], active: [] as string[], popped: [] as string[], windows: [] as Window[] }
const say = () => {
  if (!api) return
  const ids = api.panels.map(p => p.id)
  shown = { ids, active: api.panels.filter(p => p.api.isVisible).map(p => p.id), popped: api.panels.filter(p => p.api.location.type === 'popout').map(p => p.id), windows: api.getPopouts().map(p => p.window) }
  watchers.forEach(f => f())
}
export const usePanels = () => useSyncExternalStore(f => { watchers.add(f); return () => { watchers.delete(f) } }, () => shown)
export const popouts = () => shown.windows

/** The window a panel is in right now. It changes when the panel is popped out or put back. */
const Here = createContext<Window>(window)
export const useWindow = () => useContext(Here)
/**
 * A canvas stops working for good when the window it was in closes, and nothing says so. This gives the canvas a key
 * that changes when that has happened, so it is replaced by a new one.
 */
export function useCanvasKey(canvas: React.RefObject<HTMLCanvasElement | null>) {
  const here = useWindow(), [key, setKey] = useState(0)
  useEffect(() => {
    const look = () => { if (canvas.current?.getContext('2d')?.isContextLost()) setKey(k => k + 1) }
    // It is lost a moment after the window has gone. The graphics card can also be reset while the computer sleeps.
    const timers = [0, 60, 200, 500, 1000, 2000, 4000].map(ms => setTimeout(look, ms))
    here.addEventListener('focus', look); here.document.addEventListener('visibilitychange', look)
    return () => { timers.forEach(clearTimeout); here.removeEventListener('focus', look); here.document.removeEventListener('visibilitychange', look) }
  }, [here, key])
  return key
}
/** A panel that fails says so in its own place, and the rest of the editor carries on. */
class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e: Error) { console.error(e) }
  render() { return this.state.failed ? <div className="nothing"><p>This panel ran into a problem. Your project is safe.</p><button onClick={() => this.setState({ failed: false })}>Open it again</button></div> : this.props.children }
}
function Panel({ api: a, children }: { api: IDockviewPanelProps['api']; children: ReactNode }) {
  const [w, setW] = useState<Window>(() => a.getWindow())
  useEffect(() => { const f = () => setW(a.getWindow()); f(); const d = a.onDidLocationChange(f); return () => d.dispose() }, [a])
  return <Here.Provider value={w}><div className="slot"><Safe>{children}</Safe></div></Here.Provider>
}

function save() {
  clearTimeout(timer)
  timer = window.setTimeout(() => { if (api && !loading && !api.hasMaximizedGroup()) setApp({ layout: JSON.stringify(api.toJSON()) }) }, 500)
}
const sizes = (id: AnyPanel) => ({ id, component: id.startsWith('plugin:') ? 'plugin' : id, title: infoOf(id).title, minimumWidth: infoOf(id).w, minimumHeight: infoOf(id).h })
/** Where a panel goes when it's shown again, given what is there. */
function home(id: AnyPanel): { referencePanel: NonNullable<ReturnType<DockviewApi['getPanel']>>; direction: 'left' | 'right' | 'above' | 'below' | 'within' } | { direction: 'left' | 'right' | 'below' } {
  // The ones that open when asked for share the place of a panel that is there already.
  for (const to of id === 'transcript' ? ['media', 'inspector'] : id.startsWith('plugin:') ? ['inspector', 'media'] : []) { const p = api!.getPanel(to); if (p?.api.location.type === 'grid') return { referencePanel: p, direction: 'within' } }
  const near = (list: [PanelId, 'left' | 'right' | 'above' | 'below'][]) => list.map(([to, direction]) => ({ p: api!.getPanel(to), direction })).find(x => x.p?.api.location.type === 'grid')
  const at = id === 'assistant' ? undefined : near(id === 'media' ? [['player', 'left'], ['inspector', 'left'], ['timeline', 'above']] : id === 'player' ? [['inspector', 'left'], ['media', 'right'], ['timeline', 'above']] : id === 'inspector' ? [['player', 'right'], ['media', 'right'], ['timeline', 'above']] : [['player', 'below'], ['media', 'below'], ['inspector', 'below']])
  return at ? { referencePanel: at.p!, direction: at.direction } : { direction: id === 'media' ? 'left' as const : id === 'timeline' ? 'below' as const : 'right' as const }
}
export function showPanel(id: AnyPanel) {
  if (!api) return
  const p = api.getPanel(id)
  if (p) { p.api.setActive(); if (p.api.location.type === 'popout') p.api.getWindow().focus(); return }
  api.exitMaximizedGroup()
  const at = home(id)
  // Stacked on another panel, it takes the size that is there.
  api.addPanel({ ...sizes(id), position: at, ...(at.direction === 'within' ? {} : { initialWidth: infoOf(id).wide, initialHeight: infoOf(id).tall }) })
}
export function hidePanel(id: AnyPanel) { const p = api?.getPanel(id); if (p && api) { api.exitMaximizedGroup(); api.removePanel(p) } }
/** Shows it, or hides it when it is already in view. */
export function togglePanel(id: AnyPanel) { if (shown.active.includes(id)) hidePanel(id); else showPanel(id) }

const places = new Map<string, SerializedDockview>()
export function popOut(id: AnyPanel) {
  const p = api?.getPanel(id)
  if (!p || !api) return
  if (p.api.location.type === 'popout') return p.api.getWindow().focus()
  api.exitMaximizedGroup()
  const last = appSettings().popped[id], [width, height] = infoOf(id).window
  const position = last ?? { left: Math.round(screenX + (outerWidth - width) / 2), top: Math.round(screenY + Math.max(40, (outerHeight - height) / 2)), width, height }
  const grew = id === 'player' && p.api.location.type === 'grid'
  void api.addPopoutGroup(p, { position, popoutUrl: '/popout.html' }).then(ok => { if (ok && grew) roomy(true); if (!ok) notify('A new window could not be opened. Allow pop-ups for this page, then try again.', true) })
}
/** With the player in its own window, the timeline takes the height it leaves, and gives it back later. */
let was = 0, owed = 0
function roomy(on: boolean) {
  const t = api?.getPanel('timeline')
  // A timeline that is away itself gets its height when it comes back.
  if (!t || !api || t.api.location.type !== 'grid') { if (!on) owed = was; was = 0; return }
  if (on) { was = t.group.api.height; if (was < api.height * 0.66) t.group.api.setSize({ height: Math.round(api.height * 0.66) }); else was = 0 }
  else if (was || owed) { t.group.api.setSize({ height: was || owed }); was = owed = 0 }
}
export function float(id: AnyPanel) {
  const p = api?.getPanel(id)
  if (!p || !api) return
  api.exitMaximizedGroup()
  if (p.api.location.type === 'grid') places.set(id, api.toJSON())
  const [width, height] = [Math.min(infoOf(id).window[0], api.width - 60), Math.min(infoOf(id).window[1], api.height - 60, 600)]
  api.addFloatingGroup(p, { x: Math.max(20, api.width - width - 30), y: 30, width, height })
}
/** Puts a panel back where it was before it floated or left the window. */
export function dock(id: AnyPanel) {
  const p = api?.getPanel(id)
  if (!p || !api) return
  if (p.api.location.type === 'popout') return p.api.getWindow().close()
  const before = places.get(id), others = api.panels.filter(x => x.id !== id)
  places.delete(id)
  if (before && !before.popoutGroups?.length && !before.floatingGroups?.length && others.every(x => x.api.location.type === 'grid') && Object.keys(before.panels).sort().join() === api.panels.map(x => x.id).sort().join()) return load(before)
  const at = home(id), ref = 'referencePanel' in at ? at.referencePanel : null
  if (ref) p.api.moveTo({ group: ref.group, position: ({ left: 'left', right: 'right', above: 'top', below: 'bottom', within: 'center' } as const)[at.direction] })
  else p.api.moveTo({ group: api.addGroup({ direction: at.direction }), position: 'center' })
  if (at.direction !== 'within') p.api.setSize({ width: infoOf(id).wide, height: infoOf(id).tall })
}
function load(j: SerializedDockview) { loading = true; try { api!.fromJSON(j, { reuseExistingPanels: true }) } finally { loading = false } say(); save() }

/** The player on its own, with every other panel out of the way. */
export function enlarge(big: boolean) {
  const p = api?.getPanel('player')
  if (!api || !p || p.api.location.type !== 'grid') return
  if (big) api.maximizeGroup(p); else api.exitMaximizedGroup()
}
export const isFilled = () => !!api?.hasMaximizedGroup()
export const unfill = () => api?.exitMaximizedGroup()

/** Builds one of the ready-made layouts. */
export function arrange(preset: Preset) {
  if (!api) return
  const plan = PRESETS[preset]
  api.exitMaximizedGroup(); places.clear(); was = owed = 0
  load(build(plan.plan, api.width, api.height) as unknown as SerializedDockview)
  if (plan.out) popOut(plan.out)
}

/** Keys, colors and fonts for a window that shows part of the editor. */
let keys: (w: Window) => () => void = () => () => {}
export const onKeys = (f: typeof keys) => { keys = f }
const undress = new Map<Window, () => void>()
function dress(w: Window) {
  const a = mirrorLook(w.document), b = keys(w)
  void loadFonts(w).catch(() => {})
  undress.set(w, () => { a(); b() })
}

const parts: Record<string, () => ReactNode> = {}
export const definePanels = (p: Record<PanelId, () => ReactNode>) => { Object.assign(parts, p) }
const components = Object.fromEntries(IDS.map(id => [id, (props: IDockviewPanelProps) => <Panel api={props.api}>{parts[id]()}</Panel>]))
components.plugin = (props: IDockviewPanelProps) => <Panel api={props.api}><PluginPanel id={props.api.id} /></Panel>

function Tab({ api: a }: IDockviewPanelHeaderProps) {
  const id = a.id as AnyPanel, { title, Icon } = infoOf(id); usePlugins()
  return <div className="ptab" title={`Drag to move ${title}. Drop it at an edge to split, or in the middle to stack.`}><Icon /><span>{title}</span></div>
}
function Actions({ api: a, containerApi, activePanel, location }: IDockviewHeaderActionsProps) {
  const [at, setAt] = useState(a.location.type), [big, setBig] = useState(a.isMaximized()), menu = useRef<HTMLDivElement>(null), id = activePanel?.id as AnyPanel | undefined, glass = useApp().glass
  useEffect(() => { const f = () => { setAt(a.location.type); setBig(a.isMaximized()) }; f(); const d = [a.onDidLocationChange(f), containerApi.onDidMaximizedGroupChange(f)]; return () => d.forEach(x => x.dispose()) }, [a, containerApi, location])
  if (!id) return null
  const name = infoOf(id).title.toLowerCase()
  const open = (e: React.MouseEvent<HTMLElement>) => { const m = menu.current!, b = e.currentTarget.getBoundingClientRect(), w = e.currentTarget.ownerDocument.defaultView!; m.style.top = `${Math.min(b.bottom + 4, w.innerHeight - 190)}px`; m.style.left = `${Math.max(6, Math.min(w.innerWidth - 226, b.right - 220))}px`; m.togglePopover() }
  const go = (f: () => void) => () => { menu.current?.hidePopover(); f() }
  return <div className="pacts" onPointerDown={e => e.stopPropagation()}>
    {at === 'popout' ? <button className="icon" title={`Put the ${name} back in the main window`} aria-label={`Put the ${name} back`} onClick={() => dock(id)}><SquareArrowDownLeft /></button>
      : <button className="icon" title={`Open the ${name} in its own window`} aria-label={`Pop out the ${name}`} onClick={() => popOut(id)}><SquareArrowOutUpRight /></button>}
    <button className="icon" title="More" aria-label={`More for the ${name}`} aria-haspopup="menu" onClick={open}><Ellipsis /></button>
    <div ref={menu} popover="auto" className="pmenu" role="menu">
      {at === 'floating' ? <><button role="menuitem" onClick={go(() => dock(id))}><SquareArrowDownLeft />Put it back in place</button>
        <button role="menuitemcheckbox" aria-checked={glass} onClick={go(() => setApp({ glass: !glass }))}>{glass ? <Check /> : <i />}See-through when floating</button></>
        : at === 'grid' && <><button role="menuitem" onClick={go(() => float(id))}><PictureInPicture2 />Float over the others</button>
          <button role="menuitem" onClick={go(() => big ? a.exitMaximized() : a.maximize())}>{big ? <Minimize2 /> : <Maximize2 />}{big ? 'Back to normal size' : 'Fill the window'}</button></>}
      <button role="menuitem" onClick={go(() => { hidePanel(id); notify(`Hid the ${name}. Show it again with the layout button at the top.`) })}><X />Hide it</button></div>
  </div>
}
function Nothing() { return <div className="nothing"><p>Every panel is hidden.</p><button onClick={() => arrange('edit')}>Show the standard layout</button></div> }

const theme = { name: 'cuelight', className: 'dockview-theme-cuelight', gap: 6, dndOverlayMounting: 'absolute' as const, dndPanelOverlay: 'group' as const, dndTabIndicator: 'line' as const }
export function Workspace() {
  const { glass } = useApp()
  const ready = ({ api: a }: { api: DockviewApi }) => {
    api = a
    a.onDidLayoutChange(() => { say(); save() }); a.onDidActivePanelChange(say)
    a.onDidMaximizedGroupChange(() => setBig(!!a.getPanel('player')?.api.isMaximized()))
    a.onDidAddPopoutGroup(({ window: w }) => { dress(w); say() })
    a.onDidRemovePopoutGroup(() => { say(); if (a.getPanel('player')?.api.location.type === 'grid') roomy(false) })
    a.onWillClosePopoutWindow(({ window: w }) => {
      // Where the window was is remembered for next time.
      const id = a.getPopouts().find(p => p.window === w)?.group.activePanel?.id
      if (id && w.innerWidth > 50) setApp({ popped: { ...appSettings().popped, [id]: { left: w.screenX, top: w.screenY, width: w.innerWidth, height: w.innerHeight } } })
      undress.get(w)?.(); undress.delete(w)
    })
    const kept = sound(appSettings().layout)
    if (kept) try { load(kept as unknown as SerializedDockview); if (a.panels.length) return } catch { /* an older layout that no longer fits */ }
    arrange('edit')
  }
  // Popped-out windows close with the main one, and that isn't a change to the layout.
  useEffect(() => { const f = () => { loading = true; clearTimeout(timer) }; addEventListener('beforeunload', f, true); return () => { removeEventListener('beforeunload', f, true) } }, [])
  return <div className={glass ? 'desk glass' : 'desk'}><DockviewReact components={components} defaultTabComponent={Tab} rightHeaderActionsComponent={Actions} watermarkComponent={Nothing} theme={theme} defaultRenderer="always" floatingGroupBounds="boundedWithinViewport" onReady={ready} dndEdges={{ size: { value: 90, type: 'pixels' }, activationSize: { value: 14, type: 'pixels' } }} /></div>
}

/** The layout button at the top: ready-made layouts, which panels show, and the person's own layouts. */
export function LayoutMenu() {
  const { workspaces } = useApp(), { ids, popped } = usePanels(), menu = useRef<HTMLDivElement>(null), [name, setName] = useState(''), extra = working(usePlugins()).flatMap(p => p.manifest.panels.map(x => `plugin:${p.id}/${x.id}`)), all = [...IDS, ...extra, ...ids.filter(id => id.startsWith('plugin:') && !extra.includes(id))]
  const open = (e: React.MouseEvent<HTMLElement>) => { const b = e.currentTarget.getBoundingClientRect(), m = menu.current!; m.style.top = `${b.bottom + 6}px`; m.style.left = `${Math.max(6, Math.min(innerWidth - 266, b.right - 260))}px`; m.togglePopover() }
  const shut = () => menu.current?.hidePopover()
  const keep = () => { const n = name.trim(); if (!n || !api) return; api.exitMaximizedGroup(); setApp({ workspaces: [...workspaces.filter(w => w.name !== n), { name: n, layout: JSON.stringify(api.toJSON()) }].slice(-12) }); setName(''); notify(`Saved the layout as ${n}.`) }
  return <><button className="icon" aria-label="Layout" title="Layout: move, show and hide panels" aria-haspopup="menu" onClick={open}><LayoutPanelLeft /></button>
    <div ref={menu} popover="auto" className="pmenu wide" role="menu">
      <h3>Layouts</h3>
      {(Object.keys(PRESETS) as Preset[]).map(k => <button key={k} role="menuitem" title={PRESETS[k].about} onClick={() => { shut(); arrange(k) }}><Clapperboard />{PRESETS[k].name}</button>)}
      {workspaces.map(w => <div className="own" key={w.name}><button role="menuitem" onClick={() => { shut(); const j = sound(w.layout); if (j) try { load(j as unknown as SerializedDockview) } catch { notify('That layout could not be opened.', true) } }}><LayoutPanelLeft /><span>{w.name}</span></button><button className="icon" aria-label={`Delete the layout ${w.name}`} title="Delete this layout" onClick={() => setApp({ workspaces: workspaces.filter(x => x !== w) })}><Trash2 /></button></div>)}
      <form onSubmit={e => { e.preventDefault(); keep() }}><input aria-label="Name for this layout" placeholder="Save this layout as" maxLength={40} value={name} onChange={e => setName(e.target.value)} /><button disabled={!name.trim()}>Save</button></form>
      <h3>Panels</h3>
      {all.map(id => { const P = infoOf(id), on = ids.includes(id); return <button key={id} role="menuitemcheckbox" aria-checked={on} onClick={() => on ? hidePanel(id) : showPanel(id)}>{on ? <Check /> : <i />}{P.title}{popped.includes(id) && <small>in its own window</small>}</button> })}
      <hr /><button role="menuitem" onClick={() => { shut(); arrange('edit') }}><PanelLeftClose />Reset the layout</button>
    </div></>
}
