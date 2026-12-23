/** Everything the editor can do, found by typing. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Clapperboard, FileVideo, Flag, Layers, LayoutPanelLeft, Palette as Paint, Puzzle, Search, Sparkles } from 'lucide-react'
import { PANEL_IDS, PRESETS, type Preset } from '../../shared/layout.ts'
import { addLayer, cutRange, duplicatePicked, edit, keyName, placeAsset, redo, removePicked, select, selectAll, setRange, setView, undo, useView } from './client.ts'
import { addCamera } from './inspector.tsx'
import { applyStyle, openStyles, useStyles } from './looks.tsx'
import { player } from './player.ts'
import { addVisual, command, panelKey, usePlugins, working } from './plugin/host.ts'
import { openProjects } from './projects.tsx'
import { openRecorder } from './recorder.tsx'
import { openSettings } from './settings.tsx'
import { openSound } from './sound.tsx'
import { STARTERS } from './stage.tsx'
import { clock, split } from './timeline.tsx'
import { arrange, PANELS, showPanel, togglePanel } from './workspace.tsx'

type Command = { name: string; keys?: string; Icon: typeof Flag; go: () => void; more?: string }
export const openPalette = () => dispatchEvent(new CustomEvent('palette'))
export function CommandPalette({ close, exportVideo, fullscreen }: { close: () => void; exportVideo: () => void; fullscreen: () => void }) {
  const v = useView()!, p = v.project, ref = useRef<HTMLDialogElement>(null), box = useRef<HTMLDivElement>(null), [text, setText] = useState(''), [at, setAt] = useState(0), [styles] = useStyles(), added = usePlugins()
  useEffect(() => { ref.current!.showModal() }, [])
  const all = useMemo((): Command[] => {
    const mid = { x: p.settings.width / 2, y: p.settings.height / 2 }, NAMES: Record<string, string> = { text: 'text', terminal: 'terminal', browser: 'browser', chat: 'chat', code: 'code', notification: 'alert', shape: 'shape', cursor: 'mouse', adjust: 'adjustment (blur, color)', stage: '3D scene' }
    return [
      { name: 'Export video', Icon: Clapperboard, go: exportVideo }, { name: 'Play or pause', keys: 'Space', Icon: Sparkles, go: () => player.toggle() }, { name: 'Split at the playhead', keys: 'S or C', Icon: Sparkles, go: split },
      { name: 'Undo', keys: keyName('Z'), Icon: Sparkles, go: undo }, { name: 'Redo', keys: keyName('Shift+Z'), Icon: Sparkles, go: redo },
      ...(v.picks.length ? [{ name: 'Delete the selection', keys: 'Delete', Icon: Sparkles, go: () => removePicked() }, { name: 'Delete the selection and close the gap', keys: 'Shift+Delete', Icon: Sparkles, go: () => removePicked(true) }, { name: 'Duplicate the selection', keys: keyName('D'), Icon: Sparkles, go: duplicatePicked }] : []),
      { name: 'Select everything', keys: keyName('A'), Icon: Sparkles, go: () => selectAll([...p.camera, ...p.layers, ...p.audio].map(x => x.id)) },
      { name: 'Mark the start of a part', keys: 'I', Icon: Flag, go: () => setRange('from', player.time) }, { name: 'Mark the end of a part', keys: 'O', Icon: Flag, go: () => setRange('to', player.time) },
      ...(v.range ? [{ name: 'Cut out the marked part', Icon: Flag, go: () => cutRange(false) }, { name: 'Keep only the marked part', Icon: Flag, go: () => cutRange(true) }, { name: 'Clear the marked part', keys: 'X', Icon: Flag, go: () => setRange(null) }] : []),
      { name: 'Add a section at the playhead', keys: 'M', Icon: Flag, go: () => void edit([{ op: 'add_marker', marker: { at: Math.round(player.time * 100) / 100, name: 'Section' } }], 'Add section') },
      ...Object.entries(NAMES).map(([k, n]) => ({ name: `Add ${n}`, Icon: Layers, go: () => void addLayer({ ...mid, ...STARTERS[k] }, player.time) })), { name: 'Add camera move', Icon: Layers, go: () => addCamera(p, v.selected) },
      { name: 'Record the screen', Icon: Sparkles, go: openRecorder }, { name: 'Create a picture', Icon: Sparkles, go: () => dispatchEvent(new CustomEvent('image')) }, { name: 'Generate a sound effect', Icon: Sparkles, go: () => openSound('effect') }, { name: 'Generate music', Icon: Sparkles, go: () => openSound('music') }, { name: 'Generate a voiceover', Icon: Sparkles, go: () => openSound('speech') }, { name: 'Open the sound library', Icon: Sparkles, go: () => openSound('library') },
      { name: 'Styles', Icon: Paint, go: openStyles }, ...styles.map(s => ({ name: `Use the ${s.name} style`, Icon: Paint, go: () => void applyStyle(s.id) })),
      ...PANEL_IDS.map(id => ({ name: `Show or hide ${PANELS[id].title.toLowerCase()}`, Icon: PANELS[id].Icon, go: () => togglePanel(id), ...(id === 'assistant' ? { keys: keyName('J') } : {}) })), ...(Object.keys(PRESETS) as Preset[]).map(k => ({ name: `Layout: ${PRESETS[k].name}`, Icon: LayoutPanelLeft, go: () => arrange(k) })),
      ...working(added).flatMap(x => [...x.manifest.layers.map(l => ({ name: `Add ${l.name}`, more: x.manifest.name, Icon: Puzzle, go: () => addVisual(x, l.id) })), ...x.manifest.effects.map(l => ({ name: `Add the effect ${l.name}`, more: x.manifest.name, Icon: Puzzle, go: () => addVisual(x, l.id) })),
        ...x.manifest.commands.map(c => ({ name: c.name, more: x.manifest.name, Icon: Puzzle, go: () => void command(x, c.id) })), ...x.manifest.panels.map(l => ({ name: `Show or hide ${l.name}`, more: x.manifest.name, Icon: Puzzle, go: () => togglePanel(panelKey(x.id, l.id)) }))]),
      { name: 'Plugins', Icon: Puzzle, go: () => openSettings('plugins') },
      { name: v.safe ? 'Hide safe areas' : 'Show safe areas', Icon: LayoutPanelLeft, go: () => setView({ safe: !v.safe }) }, { name: v.hud ? 'Hide performance' : 'Show performance', Icon: LayoutPanelLeft, go: () => setView({ hud: !v.hud }) }, { name: 'Full screen', keys: 'F', Icon: LayoutPanelLeft, go: fullscreen },
      { name: 'All projects', keys: keyName('O'), Icon: LayoutPanelLeft, go: openProjects }, { name: 'Settings', keys: keyName(','), Icon: LayoutPanelLeft, go: () => openSettings() }, { name: 'Check for updates', Icon: LayoutPanelLeft, go: () => openSettings('updates') },
      ...p.markers.map(m => ({ name: `Go to ${m.name}`, more: clock(m.at), Icon: Flag, go: () => player.seek(m.at) })),
      ...p.layers.map(l => ({ name: `Select ${l.name || l.id}`, more: clock(l.start), Icon: Layers, go: () => { player.seek(l.start + Math.min(0.6, l.duration / 2)); select(l.id) } })),
      ...p.assets.map(a => ({ name: `Add file ${a.name}`, Icon: FileVideo, go: () => void placeAsset(a, player.time) })),
    ]
  }, [v, p, styles, added])
  const words = text.toLowerCase().split(/\s+/).filter(Boolean), list = all.filter(c => words.every(w => c.name.toLowerCase().includes(w))).sort((a, b) => words.length ? Number(b.name.toLowerCase().startsWith(words[0])) - Number(a.name.toLowerCase().startsWith(words[0])) : 0).slice(0, 60), on = Math.min(at, list.length - 1)
  useEffect(() => { box.current?.children[on]?.scrollIntoView({ block: 'nearest' }) }, [on])
  const run = (c?: Command) => { if (!c) return; ref.current!.close(); setTimeout(c.go, 0) }
  return <dialog ref={ref} className="palette" onClose={close} onClick={e => { if (e.target === ref.current) ref.current!.close() }}>
    <label><Search /><input autoFocus role="combobox" aria-expanded="true" aria-controls="commands" aria-activedescendant={list.length ? `c${on}` : undefined} aria-label="What do you want to do?" placeholder="What do you want to do?" value={text} onChange={e => { setText(e.target.value); setAt(0) }} onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((on + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % Math.max(1, list.length)) } if (e.key === 'Enter') { e.preventDefault(); run(list[on]) } }} /></label>
    <div id="commands" role="listbox" ref={box}>{list.map((c, i) => <button key={`${c.name}${i}`} id={`c${i}`} role="option" tabIndex={-1} aria-selected={i === on} onPointerMove={() => { if (i !== on) setAt(i) }} onClick={() => run(c)}><c.Icon /><span>{c.name}</span><small>{c.keys ?? c.more}</small></button>)}</div>
    {!list.length && <p className="hint">Nothing matches. The assistant can do more than what is listed here.</p>}
  </dialog>
}
