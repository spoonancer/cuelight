/** 2D characters: acting for the one that is selected, and the Character Studio panel where they are dressed and saved. */
import { useEffect, useRef, useState } from 'react'
import { Eye, Hand, Mic, Plus, Shirt, Trash2 } from 'lucide-react'
import { characterBox, drawCharacter } from '../../shared/character.ts'
import { poseAt } from '../../shared/motion.ts'
import { newProject } from '../../shared/edits.ts'
import type { SavedCharacter } from '../../shared/presets.ts'
import { FACES, layerSchema, POSES, SLOTS, type Cast, type LayerOf, type Project, type Slot, type Wear } from '../../shared/schema.ts'
import { resolve } from '../../shared/style.ts'
import type { Env } from '../../shared/render.ts'
import { WARDROBE } from '../../shared/wardrobe.ts'
import { edit, notify, post, select, setTool, useView } from './client.ts'
import { c, check, Fields, List, n, nice, pick, slide, type Row } from './fields.tsx'
import { mediaUrl, player } from './player.ts'
import { files, useJob, Working } from './looks.tsx'
import { showPanel, useCanvasKey } from './workspace.tsx'

type Acting = LayerOf<'character'>
const r2 = (v: number) => Math.round(v * 100) / 100
const FACE: Record<(typeof FACES)[number], string> = { neutral: 'Neutral', happy: 'Happy', angry: 'Angry', skeptical: 'Skeptical', wide: 'Surprised', sad: 'Sad', sleepy: 'Sleepy' }
const POSE = (v: string) => nice(v.replaceAll('_', ' '))

const pictures = new Map<string, HTMLImageElement>()
/** A still picture of a character, for lists and the studio. */
function Figure({ cast, p, size, face, pose, mark, ...rest }: { cast: Cast; p: Project; size: number; face?: string; pose?: string; mark?: Slot } & React.CanvasHTMLAttributes<HTMLCanvasElement>) {
  const ref = useRef<HTMLCanvasElement>(null), alive = useCanvasKey(ref), [, again] = useState(0)
  useEffect(() => {
    const g = ref.current!.getContext('2d')!, px = size * 2
    const l = layerSchema.parse({ id: 'figure', type: 'character', duration: 9, x: 0, y: 0, cast: { ...cast, wear: Object.fromEntries(Object.entries(cast.wear).filter(([, w]) => w)) }, idle: false, blink: false, poses: [{ at: 0, duration: 0, ...(pose ? { pose } : {}), ...(face ? { face } : {}) }] }) as Acting
    const q = resolve({ ...newProject('figure', 'Figure'), settings: p.settings, layers: [l] } as Project), on = q.layers[0] as Acting, b = characterBox(on), k = px * 0.8 / Math.max(b.h, 420)
    const env = { picture: (id: string) => { const a = p.assets.find(a => a.id === id); if (!a) return null; let im = pictures.get(a.id); if (!im) { pictures.set(a.id, im = new Image()); im.src = mediaUrl(a.file) } if (!im.complete) { im.addEventListener('load', () => again(x => x + 1), { once: true }); return null } return im.naturalWidth ? { source: im, width: im.naturalWidth, height: im.naturalHeight } : null } } as unknown as Env
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, px, px); g.setTransform(k, 0, 0, k, px / 2, px * 0.55); drawCharacter(g, env, q, on, poseAt(q, on, 1))
  })
  return <canvas key={alive} ref={ref} width={size * 2} height={size * 2} style={{ width: size, height: size }} {...rest} />
}

export function ActingGroup({ l, p, set }: { l: Acting; p: Project; set: (patch: Row) => void }) {
  const job = useJob(), here = () => Math.max(0, r2(player.time - l.start + l.trim)), voices = p.audio.filter(a => a.voice || a.id === l.voice?.clip || !a.duck)
  const act = (step: Row) => { if (player.time < l.start || player.time >= l.start + l.duration) return notify('Move the playhead to a moment where they are on screen first.'); const at = here(), same = l.poses.find(s => Math.abs(s.at - at) < 0.02); set({ poses: [...l.poses.filter(s => s !== same), { ...same, at, ...step }].sort((a, b) => Number(a.at) - Number(b.at)) }) }
  const aim = (say: string, key: 'look' | 'handL' | 'handR') => setTool({ kind: 'aim', window: false, say, not: l.id, done: q => act({ [key]: { x: q.x, y: q.y } }) })
  const speak = (clip: string) => void job.run(clip ? 'Working out how the mouth moves' : 'Stopping', () => post('/api/lipsync', { layer: l.id, clip }))
  return <><button className="wide" onClick={() => showPanel('characters')}><Shirt />Change clothes and looks</button>
    <details className="group" open><summary>Act from the playhead</summary>
      <div className="fields"><label className="field"><span>Pose</span><select value="" onChange={e => act({ pose: e.target.value })}><option value="">Choose</option>{POSES.map(v => <option key={v} value={v}>{POSE(v)}</option>)}</select></label><label className="field"><span>Face</span><select value="" onChange={e => act({ face: e.target.value })}><option value="">Choose</option>{FACES.map(v => <option key={v} value={v}>{FACE[v]}</option>)}</select></label></div>
      <div className="chips acting"><button onClick={() => aim('Click what they should look at.', 'look')}><Eye />Look at</button><button onClick={() => act({ look: null })}><Eye />Look ahead</button><button onClick={() => aim('Click where the hand on the left should reach.', 'handL')}><Hand />Reach, left hand</button><button onClick={() => aim('Click where the hand on the right should reach.', 'handR')}><Hand />Reach, right hand</button><button onClick={() => act({ handL: null, handR: null })}><Hand />Let go</button></div></details>
    <details className="group" open><summary>Speaking</summary><label className="field wide"><span><Mic /> Mouth moves with</span><select disabled={!!job.busy} value={l.voice?.clip ?? ''} onChange={e => speak(e.target.value)}><option value="">Nothing</option>{voices.map(a => <option key={a.id} value={a.id}>{a.name || 'Sound'}, at {a.start.toFixed(1)} s</option>)}</select></label>
      {!voices.length && <p className="hint">Add a voiceover first. For the voice in a video, press Separate its sound on that video.</p>}<Working what={job.busy} /></details>
    {!!l.poses.length && <List title="Acting" add="Add a step at the playhead" open={l.poses.length < 13} rows={l.poses.map(s => ({ pose: '', face: '', ...s, at: r2(s.at + l.start - l.trim) }))} blank={() => ({ at: r2(player.time), duration: 0.45, pose: 'stand', face: '' })}
      set={rows => set({ poses: rows.map(s => Object.fromEntries(Object.entries({ ...(s as Row), at: Math.max(0, r2(Number(s.at) - l.start + l.trim)) } as Row).filter(([k, v]) => !((k === 'pose' || k === 'face') && v === '')))) })}
      fields={[pick('pose', 'Pose', [{ v: '', label: 'Keep' }, ...POSES.map(v => ({ v, label: POSE(v) }))]), pick('face', 'Face', [{ v: '', label: 'Keep' }, ...FACES.map(v => ({ v, label: FACE[v] }))]), n('at', 'Starts at', 0.1, 0), n('duration', 'Takes', 0.05, 0)]} />}</>
}

const PLACES: Record<Slot, string> = { hair: 'Hair', head_top: 'Hat', face_eyes: 'Glasses', face_mouth: 'Beard or mask', neck: 'Neck', torso_front: 'Top', back: 'Back', hand_L: 'Left hand', hand_R: 'Right hand' }
export function CharacterStudio() {
  const { project: p, selected } = useView()!, [list, setList] = useState<SavedCharacter[]>([]), [slot, setSlot] = useState<Slot>('hair'), [name, setName] = useState(''), [sure, setSure] = useState(''), job = useJob(), drag = useRef<{ x: number; y: number; w: Wear } | null>(null)
  const load = () => { void fetch('/api/characters').then(r => r.json()).then(c => { if (Array.isArray(c)) setList(c) }).catch(() => {}) }
  useEffect(load, [])
  const l = p.layers.find((x): x is Acting => x.id === selected && x.type === 'character'), saved = list.find(c => c.id === l?.from)
  const spawn = (c: SavedCharacter) => void job.run('', async () => { const { id } = await post<{ id: string }>('/api/characters/spawn', { id: c.id, at: player.time }); select(id) })
  const set = (cast: Row, label = 'Change the character') => l && void edit([{ op: 'update_layer', id: l.id, patch: { cast } }], label)
  const wear = (patch: Partial<Wear> | null) => set({ wear: { [slot]: patch && { ...(l!.cast.wear[slot] ?? {}), ...patch } } }, 'Change the outfit')
  const save = (o: object) => void job.run('Saving', async () => { const c = await post<SavedCharacter>('/api/characters/save', { layer: l!.id, ...o }); setName(''); load(); notify(`Saved ${c.name}.`) })
  const on = l?.cast.wear[slot]
  return <div className="inspector studio" aria-label="Characters">
    {l ? <>
      <div className="look"><Figure cast={l.cast} p={p} size={190} style={{ width: 190, height: 190, cursor: on ? 'move' : 'default', touchAction: 'none' }} title={on ? `Drag to move the ${PLACES[slot].toLowerCase()}` : ''}
        onPointerDown={e => { if (!on || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, w: on } }}
        onPointerUp={e => { const d = drag.current; drag.current = null; if (!d) return; const k = Math.max(characterBox(l).h, 420) / (190 * 0.8), dx = (e.clientX - d.x) * k, dy = (e.clientY - d.y) * k; if (Math.hypot(dx, dy) > 4) wear({ x: r2(d.w.x + dx), y: r2(d.w.y + dy) }) }} /></div>
      <div className="slots" role="tablist" aria-label="Where on the body">{SLOTS.map(s => <button key={s} role="tab" aria-selected={s === slot} className={l.cast.wear[s] ? 'has' : ''} onClick={() => setSlot(s)}>{PLACES[s]}</button>)}</div>
      <div className="rack">{[{ id: '', name: 'Nothing' }, ...WARDROBE.filter(i => i.slot === slot)].map(i => <button key={i.id} aria-pressed={i.id ? on?.item === i.id : !on} title={i.name} onClick={() => i.id ? wear({ item: i.id, assetId: '' }) : wear(null)}><Figure cast={{ ...l.cast, wear: { ...l.cast.wear, [slot]: i.id ? { color: '$primary', color2: '$accent', ...(on ?? {}), item: i.id, assetId: '', x: 0, y: 0, scale: 1, rotation: 0 } : undefined } } as Cast} p={p} size={64} /><span>{i.name}</span></button>)}</div>
      <Fields row={on ? on as unknown as Row : { assetId: '' }} set={x => 'assetId' in x ? wear(x.assetId ? { assetId: String(x.assetId), item: '' } : null) : wear(x as Partial<Wear>)} list={[...(on ? [c('color', 'Color'), c('color2', 'Second color')] : []), { ...pick('assetId', 'Or a picture of yours', files(p, 'image', 'None')), wide: true }, ...(on ? [slide('scale', 'Size', 0.2, 3, 0.05, 0.01, 20), slide('rotation', 'Turn', -180, 180, 1, -3600, 3600), n('x', 'Left or right', 2), n('y', 'Up or down', 2)] : [])]} />
      <details className="group" open><summary>Body</summary><Fields row={l.cast as unknown as Row} set={x => set(x)} list={[pick('rig', 'Kind', [{ v: 'person', label: 'Person' }, { v: 'bean', label: 'Bean, with floating hands' }]), pick('eyes', 'Eyes', [{ v: 'round', label: 'Round' }, { v: 'dot', label: 'Dots' }]), c('skin', 'Skin'), c('top', 'Shirt'), c('bottom', 'Pants'), c('shoes', 'Shoes'), c('outline', 'Outline'), n('line', 'Outline width', 1, 0, 30), slide('head', 'Head', 0.5, 2, 0.05, 0.3, 3), slide('body', 'Body', 0.5, 2, 0.05, 0.3, 3), slide('width', 'Width', 0.5, 2, 0.05, 0.3, 3), slide('arms', 'Arms', 0.5, 2, 0.05, 0.3, 3), slide('legs', 'Legs', 0.3, 2, 0.05, 0.3, 3)]} /></details>
      <details className="group" open><summary>Save for other videos</summary><form onSubmit={e => { e.preventDefault(); if (name.trim()) save({ name: name.trim(), outfit: false }) }}><label className="field wide"><span>Name</span><input value={name} maxLength={80} placeholder={saved?.name ?? l.cast.name} onChange={e => setName(e.target.value)} /></label>
        <div className="chips">{saved?.mine && <button type="button" disabled={!!job.busy} onClick={() => save({ id: saved.id, name: name.trim() || saved.name, outfit: !!saved.base })}>Save changes</button>}<button disabled={!name.trim() || !!job.busy}><Plus />Save as new</button>{l.from && <button type="button" disabled={!name.trim() || !!job.busy} title="Follows the first character: change its body, and this one changes too" onClick={() => save({ name: name.trim(), outfit: true })}><Shirt />Save as another outfit</button>}</div></form><Working what={job.busy} /></details>
    </> : <p className="hint first">Choose a character to add at the playhead, or select one in your video to change its clothes.</p>}
    <details className="group" open><summary>Your characters</summary><div className="rack cast">{list.map(x => <div key={x.id}><button title={`Add ${x.name} at the playhead`} onClick={() => spawn(x)}><Figure cast={{ ...x.cast, wear: Object.fromEntries(Object.entries(x.cast.wear).filter(([, w]) => w?.item)) }} p={p} size={86} face="happy" /><span>{x.name}</span></button>{x.mine && <button className="icon" aria-label={`Delete ${x.name}`} title={sure === x.id ? 'Press again to delete' : 'Delete'} onClick={() => { if (sure !== x.id) return setSure(x.id); setSure(''); void job.run('', async () => { await post('/api/characters/delete', { id: x.id }); load() }) }}><Trash2 />{sure === x.id && 'Sure?'}</button>}</div>)}</div></details>
  </div>
}
