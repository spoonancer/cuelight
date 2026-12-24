/** Parts of the Properties panel for color, mixing, depth, speed, following, sound and 3D scenes. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Activity, Box, Crosshair, Gauge, LoaderCircle, Orbit, Palette, Plus, Rabbit, RotateCcw, ScanFace, Snail, Snowflake, Sparkles, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { BLENDS, EASES, gradeSchema, type AudioClip, type Grade, type Item3, type Layer, type LayerOf, type Project } from '../../shared/schema.ts'
import type { Edit } from '../../shared/edits.ts'
import { contentAt, fileAt } from '../../shared/ramp.ts'
import { SFX_SLOTS, type SavedStyle } from '../../shared/presets.ts'
import { chat, current, edit, notify, post, setTool, sounds, subscribe } from './client.ts'
import { c, check, Control, Fields, List, n, nice, pick, slide, t, type Row } from './fields.tsx'
import { player } from './player.ts'

const r2 = (v: number) => Math.round(v * 100) / 100, short = () => Math.random().toString(36).slice(2, 7)
const EASE = EASES.map(v => ({ v, label: v === 'style' ? 'From the style' : nice(v) }))
export const files = (p: Project, kind: string, none: string) => [{ v: '', label: none }, ...p.assets.filter(a => a.kind === kind).map(a => ({ v: a.id, label: a.name }))]

/** Something slow that is running. Pressing again while it does would only do it twice. */
export function useJob() {
  const [busy, setBusy] = useState(''), alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  return { busy, run: async <T,>(what: string, job: () => Promise<T>) => { setBusy(what); try { return await job() } catch (e) { notify((e as Error).message, true) } finally { if (alive.current) setBusy('') } } }
}
export const Working = ({ what }: { what: string }) => what ? <p className="hint working" role="status"><LoaderCircle className="spin" />{what}</p> : null

const NONE = gradeSchema.parse({})
export function ColorGroup({ grade, p, set, title = 'Color' }: { grade: Grade | null; p: Project; set: (g: Grade | null) => void; title?: string }) {
  const g = grade ?? NONE, luts = p.assets.some(a => a.kind === 'lut')
  return <details className="group" open={!!grade || undefined}><summary>{title}</summary>
    <Fields row={g} set={x => set({ ...g, ...x } as Grade)} list={[slide('exposure', 'Brightness', -2, 2, 0.05, -4, 4), slide('contrast', 'Contrast', -1, 1, 0.02), slide('saturation', 'Color strength', -1, 1, 0.02), slide('temperature', 'Cool to warm', -1, 1, 0.02), slide('vignette', 'Dark corners', 0, 1, 0.02), slide('grain', 'Film grain', 0, 1, 0.02),
      ...(luts ? [{ ...pick('lut', 'Color table', files(p, 'lut', 'None')), wide: true }, ...(g.lut ? [slide('lutAmount', 'Table strength', 0, 1, 0.02)] : [])] : [])]} />
    {!luts && <p className="hint">Import a .cube file to use a ready-made color look.</p>}
    {grade && <button className="add" onClick={() => set(null)}><RotateCcw />Back to the original colors</button>}
  </details>
}
const MIX: Record<(typeof BLENDS)[number], string> = { normal: 'Normal', multiply: 'Multiply (darker)', screen: 'Screen (lighter)', overlay: 'Overlay', add: 'Add light', darken: 'Darken', lighten: 'Lighten', 'soft-light': 'Soft light', difference: 'Difference' }
export function MixGroup({ l, set }: { l: Layer; set: (patch: Row) => void }) {
  const crop = l.crop ?? { left: 0, top: 0, right: 0, bottom: 0, feather: 0 }, used = l.blend !== 'normal' || !!l.crop || !!l.key || (l.type !== 'adjust' && l.blur > 0), footage = l.type === 'video' || l.type === 'image'
  // Opposite sides may not meet, or nothing would be left.
  const cut = (x: Row) => { const q = { ...crop, ...x } as typeof crop; for (const [a, b] of [['left', 'right'], ['top', 'bottom']] as const) if (q[a] + q[b] > 0.98) q[a in x ? b : a] = r2(0.98 - q[a in x ? a : b]); set({ crop: q.left || q.top || q.right || q.bottom || q.feather ? q : null }) }
  return <details className="group" open={used || undefined}><summary>Crop and mix</summary>
    <Fields row={l as unknown as Row} set={set} list={[{ ...pick('blend', 'Mixes with what is below', BLENDS.map(v => ({ v, label: MIX[v] }))), wide: true }, ...(l.type === 'adjust' ? [] : [slide('blur', 'Blur', 0, 80, 1, 0, 400)])]} />
    {l.type !== 'adjust' && l.type !== 'stage' && <Fields row={crop} set={cut} list={[slide('left', 'Cut from the left', 0, 0.95, 0.01), slide('right', 'Cut from the right', 0, 0.95, 0.01), slide('top', 'Cut from the top', 0, 0.95, 0.01), slide('bottom', 'Cut from the bottom', 0, 0.95, 0.01), slide('feather', 'Soft edge', 0, 200, 2, 0, 1000)]} />}
    {footage && <><label className="check"><input type="checkbox" checked={!!l.key} onChange={e => set({ key: e.target.checked ? {} : null })} />Remove a green screen</label>
      {l.key && <Fields row={l.key} set={x => set({ key: { ...l.key, ...x } })} list={[c('color', 'Color to remove'), slide('amount', 'How much', 0, 1, 0.01), slide('soft', 'Soft edge', 0, 1, 0.01)]} />}</>}
  </details>
}
export function DepthGroup({ l, set }: { l: Layer; set: (patch: Row) => void }) {
  return <details className="group" open={l.is3D || undefined}><summary>Tilt in 3D</summary>
    <label className="check"><input type="checkbox" checked={l.is3D} onChange={e => set({ is3D: e.target.checked, ...(e.target.checked && !l.rotateX && !l.rotateY && !l.z ? { rotateY: -24, rotateX: 8 } : {}) })} />Give it depth</label>
    {l.is3D && <><Fields row={l as unknown as Row} set={set} list={[slide('rotateY', 'Turn left or right', -80, 80, 1, -3600, 3600), slide('rotateX', 'Tip up or down', -80, 80, 1, -3600, 3600), slide('z', 'Nearer or farther', -1500, 900, 10, -20000, 20000)]} /><p className="hint">Tilt a camera move to turn everything that has depth together.</p></>}
  </details>
}

/** Changing how fast a video runs moves everything after it, so it keeps showing the same footage. */
function paced(l: LayerOf<'video'>, patch: { ramp?: { at: number; speed: number }[]; speed?: number }): Edit[] {
  const next = { ...l, ...patch }, end = l.start + l.duration, long = Math.max(0.05, Math.round((contentAt(next, fileAt(l, l.trim + l.duration)) - contentAt(next, fileAt(l, l.trim))) * 1000) / 1000), trim = Math.round(contentAt(next, fileAt(l, l.trim)) * 1000) / 1000, by = Math.round((long - l.duration) * 1000) / 1000
  const change: Edit = { op: 'update_layer', id: l.id, patch: { ...patch, trim, duration: long } }, shift: Edit = { op: 'shift_time', from: end, by }
  return Math.abs(by) < 0.002 ? [change] : by > 0 ? [shift, change] : [change, shift]
}
export function SpeedGroup({ l, set, apart }: { l: LayerOf<'video'>; p: Project; set: (patch: Row) => void; apart: boolean }) {
  const here = () => { const t = player.time; if (t < l.start || t >= l.start + l.duration) { notify('Move the playhead to a moment of this video first.'); return null } return t - l.start + l.trim }
  const around = (fast: number, long: number, label: string) => { const t = here(); if (t === null) return; const base = l.ramp.length ? 1 : l.speed, a = Math.max(0, r2(t - 0.35)); void edit(paced(l, { ramp: [{ at: a, speed: base }, { at: r2(a + 0.35), speed: fast }, { at: r2(a + 0.35 + long), speed: fast }, { at: r2(a + 0.7 + long), speed: base }] }), label) }
  const freeze = () => { if (here() !== null) void edit([{ op: 'freeze_frame', id: l.id, at: r2(player.time), duration: 1.5 }], 'Freeze this frame') }
  if (l.freeze !== null) return <p className="hint">This is a frozen frame. Drag its end on the timeline to hold it longer.</p>
  return <details className="group" open><summary>Speed</summary>
    <div className="chips"><button onClick={freeze}><Snowflake />Freeze here</button><button disabled={apart} onClick={() => around(0.35, 1.2, 'Slow motion')}><Snail />Slow motion here</button><button disabled={apart} onClick={() => around(3, 1, 'Speed up')}><Rabbit />Speed up here</button>{!!l.ramp.length && <button disabled={apart} onClick={() => void edit(paced(l, { ramp: [], speed: 1 }), 'Back to normal speed')}><Gauge />Back to normal</button>}</div>
    {apart && <p className="hint">Its sound is separate, so its speed can't change. Put the sound back first.</p>}
    {!!l.ramp.length && <List title="Speed points" add="Add a point at the playhead" open={l.ramp.length < 9} rows={l.ramp.map(x => ({ ...x, at: r2(x.at + l.start - l.trim) }))} set={rows => set({ ramp: rows.map(x => ({ speed: Number(x.speed), at: Math.max(0, r2(Number(x.at) - l.start + l.trim)) })).sort((a, b) => a.at - b.at) })} blank={() => ({ at: r2(player.time), speed: 1 })} fields={[n('at', 'At', 0.1, 0), n('speed', 'Speed', 0.1, 0.1, 10)]} />}
  </details>
}

export function FollowGroup({ l, p, set }: { l: Layer; p: Project; set: (patch: Row) => void }) {
  const job = useJob(), videos = p.layers.some(x => x.type === 'video' && x.id !== l.id)
  const inside = l.type === 'video', aim = (say: string, go: (at: { x: number; y: number }) => void) => { if (player.time < l.start || player.time >= l.start + l.duration) return notify('Move the playhead to a moment where it is on screen first.'); setTool({ kind: 'aim', window: false, say, not: inside ? undefined : l.id, done: q => go(q) }) }
  const pin = () => aim('Click what it should follow in the video. Choose a spot with a clear shape on it.', q => void job.run('Following it through the video', async () => { if (l.type === 'adjust') await edit([{ op: 'update_layer', id: l.id, patch: { x: Math.round(q.x), y: Math.round(q.y), pin: null } }], 'Place it on the subject'); const got = await post<{ lost: boolean; followed: { from: number; to: number } }>('/api/track', { layer: l.id, t: player.time, ...q, grow: false }); notify(got.lost ? `Followed it from ${got.followed.from.toFixed(1)} to ${got.followed.to.toFixed(1)} seconds, then lost it.` : 'It now follows that spot.') }))
  const frame = () => aim('Click who or what should stay in view, such as a face.', q => void job.run('Watching where they go', async () => { const got = await post<{ lost: boolean }>('/api/reframe', { video: l.id, t: player.time, ...q }); notify(got.lost ? 'Done, but it lost them for part of the video. Try again from another moment there.' : 'The video now fills the picture and keeps them in view.') }))
  if (!inside && !videos) return null
  return <details className="group" open={!!l.pin || undefined}><summary>{inside ? 'Keep someone in view' : 'Follow something'}</summary>
    {inside ? <><p className="hint first">Fills the picture with this video and moves the view with one person or thing. Made for turning wide footage into tall.</p><button className="add" disabled={!!job.busy} onClick={frame}><ScanFace />Choose who to follow</button></>
      : l.pin ? <><Control f={check('size', 'Also grow and shrink with it')} row={l.pin} set={x => set({ pin: { ...l.pin, ...x } })} /><div className="chips"><button disabled={!!job.busy} onClick={pin}><Crosshair />Choose again</button><button onClick={() => set({ pin: null })}><X />Stop following</button></div></>
        : <><p className="hint first">Sticks to something that moves in a video under it. With an adjustment, that blurs or pixelates a face.</p><button className="add" disabled={!!job.busy} onClick={pin}><Crosshair />Choose what to follow</button></>}
    <Working what={job.busy} />
  </details>
}
export function SoundGroup({ a, p }: { a: AudioClip; p: Project }) {
  const job = useJob(), beats = p.assets.find(x => x.id === a.assetId)?.beats
  return <><details className="group" open={!!(a.low || a.mid || a.high || a.clean) || undefined}><summary>Clean up and tone</summary><Fields row={a} set={patch => void edit([{ op: 'update_audio', id: a.id, patch }], 'Change the tone')} list={[slide('clean', 'Remove background noise', 0, 1, 0.05), slide('low', 'Bass', -12, 12, 0.5, -24, 24), slide('mid', 'Middle', -12, 12, 0.5, -24, 24), slide('high', 'Treble', -12, 12, 0.5, -24, 24)]} /></details>
    {!a.voice && <button className="wide" disabled={!!job.busy} title="Shows the beats on the timeline, and other blocks snap to them" onClick={() => void job.run('Finding the beat', async () => { const got = await post<{ tempo: number }>('/api/beats', { asset: a.assetId }); notify(`Found the beat at ${got.tempo} a minute. Blocks on the timeline now snap to it.`) })}><Activity />{beats ? `${beats.length} beats found` : 'Find the beat'}</button>}<Working what={job.busy} /></>
}

let styles: SavedStyle[] = []
/** The styles that can be chosen. Read again whenever a list of them comes on screen. */
export function useStyles(): [SavedStyle[], () => void] {
  const [, again] = useState(0), load = () => { void fetch('/api/styles').then(r => r.json()).then(s => { if (Array.isArray(s)) { styles = s; again(x => x + 1) } }).catch(() => {}) }
  useEffect(load, [])
  return [styles, load]
}
export const openStyles = () => dispatchEvent(new CustomEvent('styles'))
export const applyStyle = (id: string | null, restyle = false) => post<SavedStyle>('/api/styles/apply', { id, restyle }).catch(e => notify(e.message, true))
export function StyleGroup({ p }: { p: Project }) {
  const [list] = useStyles(), on = p.settings.style, text = p.layers.some(l => l.type === 'text' && !l.role || l.type === 'captions' && !l.styled)
  return <details className="group" open><summary>Style</summary>
    <label className="field wide"><span>Colors, letters and motion</span><select value={on?.id ?? ''} onChange={e => void applyStyle(e.target.value || null)}><option value="">No style</option>{on && !list.some(s => s.id === on.id) && <option value={on.id}>{on.name}</option>}{list.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    {on && text && <button className="add" onClick={() => void applyStyle(on.id, true).then(() => notify('Text and captions now follow the style.'))}><Palette />Restyle my text and captions</button>}
    <button className="add" onClick={openStyles}><Palette />Styles</button>
  </details>
}
/** Everything about styles: choosing one, its colors, its rules for the assistant, and saving the look of this video as a new one. */
export function StylesDialog({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), v = useSyncExternalStore(subscribe, current)!, [list, load] = useStyles(), [at, setAt] = useState(v.project.settings.style?.id ?? ''), [name, setName] = useState(''), job = useJob(), s = list.find(x => x.id === at) ?? list[0], using = v.project.settings.style?.id === s?.id, library = useSyncExternalStore(subscribe, sounds)?.library ?? []
  const [rules, setRules] = useState(''), [sure, setSure] = useState(false), [deep, setDeep] = useState(true), talk = useSyncExternalStore(subscribe, chat), able = !!talk && talk.account === 'plan' && (talk.provider === 'claude' || talk.provider === 'chatgpt'), who = talk?.provider === 'chatgpt' ? 'ChatGPT' : 'Claude'
  // The assistant may have rewritten a style.
  useEffect(() => { if (talk && !talk.busy) load() }, [talk?.busy])
  const explain = (x: SavedStyle) => post('/api/assistant/send', { text: `Write a deep breakdown of my style "${x.name}", so another video like it can be made from the description alone. Read it with get_style_playbook (style_id ${x.id}), study how its video was made and look closely at the frames. Then save the breakdown and a better description with save_style_from_project, giving style_id ${x.id}. Don't change the video.`, selected: null, playhead: player.time }).then(() => notify(`${who} is studying the video. The description is updated when it's done.`)).catch(e => notify(e.message, true))
  useEffect(() => { ref.current!.showModal() }, [])
  useEffect(() => { setRules(s?.playbook ?? ''); setSure(false) }, [s?.id, s?.playbook])
  const save = () => void job.run('Saving the look of this video', async () => { const got = await post<SavedStyle>('/api/styles/save', { name: name.trim() }); setName(''); load(); setAt(got.id); if (able && deep && !talk!.busy) await explain(got); else notify(`Saved the ${got.name} style.`) })
  const change = (patch: object) => void job.run('', async () => { await post('/api/styles/update', { id: s.id, ...patch }); load() })
  return <dialog ref={ref} className="browser styles" onClose={close} onClick={e => { if (e.target === ref.current) ref.current!.close() }}><div>
    <header><h2>Styles</h2><button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
    <div className="styling"><div className="pickstyle" role="listbox" aria-label="Styles">{list.map(x => <button key={x.id} role="option" aria-selected={x.id === s?.id} onClick={() => setAt(x.id)}><span className="dots">{Object.values(x.tokens.colors).map((q, i) => <i key={i} style={{ background: q }} />)}</span><span>{x.name}{x.id === v.project.settings.style?.id && <small>in use</small>}</span></button>)}
      <form onSubmit={e => { e.preventDefault(); if (name.trim()) save() }}><label className="field"><span>Save this video's look as a style</span><input placeholder="Name" maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>{able && <label className="check"><input type="checkbox" checked={deep} onChange={e => setDeep(e.target.checked)} />Have {who} describe in depth how to recreate it</label>}<button disabled={!name.trim() || !!job.busy}><Plus />Save</button></form><Working what={job.busy} /></div>
      {s && <section><h3>{s.name}</h3><p>{s.about || 'Your own style.'}</p>
        <div className="refs">{s.references.map(f => <img key={f} alt="" src={`/style/${s.id}/${encodeURIComponent(f)}`} />)}</div>
        <div className="actions"><button className="primary" disabled={using} onClick={() => void applyStyle(s.id).then(() => notify(`Using the ${s.name} style.`))}>{using ? 'In use' : 'Use this style'}</button><button onClick={() => void applyStyle(s.id, true).then(() => notify('Everything on the timeline now follows the style.'))}>Use it and restyle my text</button>{using && <button onClick={() => void applyStyle(null)}>Stop using it</button>}
          {s.mine && <button className="danger" onClick={() => { if (!sure) return setSure(true); void job.run('', async () => { await post('/api/styles/delete', { id: s.id }); setAt(''); load() }) }}><Trash2 />{sure ? 'Delete it for good' : 'Delete'}</button>}</div>
        {s.mine ? <><h4>Colors</h4><Fields key={s.id} row={s.tokens.colors} set={x => change({ tokens: { ...s.tokens, colors: { ...s.tokens.colors, ...x } } })} list={[c('primary', 'Main'), c('accent', 'Accent'), c('bg', 'Background'), c('text', 'Text')]} />
          <h4>Letters and motion</h4><Fields key={`m${s.id}`} row={{ ...s.tokens, ...s.tokens.motion, loudness: s.audio.loudness, duck: s.audio.duck }} set={x => { const [k, val] = Object.entries(x)[0]; change(k in s.tokens ? { tokens: { ...s.tokens, [k]: val } } : k in s.tokens.motion ? { tokens: { ...s.tokens, motion: { ...s.tokens.motion, [k]: val } } } : { audio: { ...s.audio, [k]: val } }) }}
            list={[pick('headingFont', 'Headings', ['sans', 'serif', 'poster', 'mono']), pick('bodyFont', 'Body text', ['sans', 'serif', 'poster', 'mono']), slide('stiffness', 'Snappiness', 40, 500, 5, 10, 1000), slide('damping', 'Calmness', 4, 40, 1, 1, 100), n('maxZoom', 'Closest zoom (0 is any)', 0.1, 0, 20), n('duck', 'Music under speech (dB)', 1, 0, 40), n('loudness', 'Loudness (LUFS)', 1, -40, 0)]} />
          <h4>Sounds</h4>{library.length ? <div className="fields">{Object.entries(SFX_SLOTS).map(([k, label]) => <label className="field" key={k}><span>{label}</span><select value={s.audio.sounds[k as keyof typeof SFX_SLOTS]?.id ?? ''} onChange={e => { const x = library.find(l => l.id === e.target.value), next: Record<string, unknown> = { ...s.audio.sounds }; if (x) next[k] = { id: x.id, name: x.name.slice(0, 120) }; else delete next[k]; change({ audio: { ...s.audio, sounds: next } }) }}><option value="">Any that fits</option>{library.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>)}</div> : <p className="hint">Sounds you make are kept in your library, and can then be given a job in the style.</p>}
          <h4>How to recreate it</h4>{able && <button disabled={talk!.busy} onClick={() => void explain(s)}><Sparkles />{talk!.busy ? `${who} is working` : `Have ${who} describe it in depth`}</button>}<p className="hint">The assistant follows this when it edits in the style. You can change it.</p><textarea rows={16} aria-label="Rules for the assistant" value={rules} onChange={e => setRules(e.target.value)} onBlur={() => { if (rules !== s.playbook) change({ playbook: rules }) }} />
          {s.recipe && <details><summary>Measured from the video</summary><pre>{s.recipe.replaceAll('**', '')}</pre></details>}</>
          : <><h4>Rules for the assistant</h4><pre>{s.playbook}</pre><p className="hint">This style comes with the app. Use it, change the video as you like, and save that as a style of your own.</p></>}
      </section>}</div></div></dialog>
}

const SHAPES3 = [{ v: 'box', label: 'Box' }, { v: 'sphere', label: 'Ball' }, { v: 'cylinder', label: 'Cylinder' }, { v: 'cone', label: 'Cone' }, { v: 'torus', label: 'Ring' }, { v: 'plane', label: 'Flat card' }]
export function SceneGroup({ l, p, set }: { l: LayerOf<'stage'>; p: Project; set: (patch: Row) => void }) {
  const models = p.assets.filter(a => a.kind === 'model'), inside = p.layers.filter(x => !['stage', 'cursor', 'adjust'].includes(x.type) && !l.items.some(i => i.layer === x.id)), name = (i: Item3) => i.kind === 'model' ? p.assets.find(a => a.id === i.assetId)?.name ?? 'Model' : i.kind === 'layer' ? p.layers.find(x => x.id === i.layer)?.name || i.layer : SHAPES3.find(s => s.v === i.kind)!.label
  const add = (what: string) => { const [kind, id] = what.split(':'), x = Math.round((l.items.length % 2 ? 1 : -1) * Math.ceil(l.items.length / 2) * 18) / 10; set({ items: [...l.items, { id: `item-${short()}`, x, ...(kind === 'model' ? { kind, assetId: id, size: 2 } : kind === 'layer' ? { kind, layer: id, size: 2.2, y: 0.1 } : { kind, size: 1.4, ...(kind === 'plane' ? { width: 2.4 } : {}) }) }] }) }
  const change = (i: Item3, x: Row) => set({ items: l.items.map(q => q.id === i.id ? { ...q, ...x } : q) }), at = Math.max(0, r2(player.time - l.start + l.trim)), last = (k: 'orbit' | 'tilt' | 'distance') => l.moves.filter(m => m[k] !== undefined).at(-1)?.[k] ?? l[k]
  const move = (patch: Row) => set({ moves: [...l.moves, { at, duration: 2, ...patch }].sort((a, b) => Number(a.at) - Number(b.at)) })
  return <><details className="group" open><summary>In the scene<small>{l.items.length || ''}</small></summary>
    <label className="field wide"><span>Add something</span><select value="" onChange={e => { if (e.target.value) add(e.target.value) }}><option value="">Choose what to add</option><optgroup label="Shapes">{SHAPES3.map(s => <option key={s.v} value={s.v}>{s.label}</option>)}</optgroup>{!!models.length && <optgroup label="3D models">{models.map(m => <option key={m.id} value={`model:${m.id}`}>{m.name}</option>)}</optgroup>}{!!inside.length && <optgroup label="Layers of this video">{inside.map(x => <option key={x.id} value={`layer:${x.id}`}>{x.name || x.id}</option>)}</optgroup>}</select></label>
    {!models.length && <p className="hint">Import a .glb file to use a 3D model.</p>}
    {l.items.map(i => <details className="item" key={i.id}><summary><Box /><span>{name(i)}</span><button className="icon" aria-label={`Remove ${name(i)}`} title="Remove" onClick={e => { e.preventDefault(); set({ items: l.items.filter(q => q.id !== i.id) }) }}><X /></button></summary>
      <Fields row={i as unknown as Row} set={x => change(i, x)} list={[slide('x', 'Left or right', -6, 6, 0.1, -1000, 1000), slide('y', 'Height', 0, 5, 0.1, -1000, 1000), slide('z', 'Nearer or farther', -6, 6, 0.1, -1000, 1000), slide('ry', 'Turn', -180, 180, 1, -36000, 36000), slide('size', 'Size', 0.1, 6, 0.1, 0.01, 1000), ...(i.kind === 'model' || i.kind === 'layer' ? [] : [c('color', 'Color'), slide('metal', 'Metal', 0, 1, 0.05), slide('rough', 'Rough', 0, 1, 0.05), slide('glow', 'Glow', 0, 3, 0.1, 0, 5)]), ...(i.kind === 'box' || i.kind === 'plane' ? [pick('assetId', 'Picture on it', files(p, 'image', 'None'))] : []), slide('spin', 'Spin', -180, 180, 5, -3600, 3600), slide('float', 'Bob up and down', 0, 1, 0.05, 0, 5), ...(i.kind === 'model' ? [t('clip', 'Animation (empty is the first)')] : []), ...(i.kind === 'layer' ? [check('billboard', 'Always face the camera')] : [])]} /></details>)}
  </details>
  <details className="group" open><summary>Move its camera from the playhead</summary><div className="chips"><button onClick={() => move({ orbit: last('orbit') + 60, duration: 4 })}><Orbit />Circle around</button><button onClick={() => move({ tilt: Math.min(80, last('tilt') + 25) })}><Orbit />Rise</button><button onClick={() => move({ distance: r2(Math.max(0.5, last('distance') * 0.6)) })}><ZoomIn />Push in</button><button onClick={() => move({ distance: r2(last('distance') * 1.6) })}><ZoomOut />Pull out</button></div>
    <List title="Camera moves" add="Add a move at the playhead" open={!!l.moves.length && l.moves.length < 7} rows={l.moves.map(m => ({ orbit: '', tilt: '', distance: '', ...m, at: r2(m.at + l.start - l.trim) }))} blank={() => ({ at: r2(player.time), duration: 1.5, ease: 'inOut', orbit: last('orbit') })}
      set={rows => set({ moves: rows.map(m => Object.fromEntries(Object.entries({ ...(m as Row), at: Math.max(0, r2(Number(m.at) - l.start + l.trim)) } as Row).filter(([, v]) => v !== ''))) })} fields={m => [n('at', 'Starts at', 0.1, 0), n('duration', 'Takes', 0.1, 0), ...(m.orbit === '' ? [] : [n('orbit', 'Around', 5)]), ...(m.tilt === '' ? [] : [n('tilt', 'Above', 5, -89, 89)]), ...(m.distance === '' ? [] : [n('distance', 'Distance', 0.5, 0.1, 500)]), pick('ease', 'Feel', EASE)]} /></details></>
}
