import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Captions as CaptionsIcon, CircleAlert, Download, LoaderCircle, RotateCw, Trash2 } from 'lucide-react'
import { LOCAL_MODELS, modelFor, type LocalModel, type LocalState, type Role } from '../../shared/local.ts'
import { CAPTION_LOOKS, type LayerOf } from '../../shared/schema.ts'
import { spokenKey } from '../../shared/duck.ts'
import { groups } from '../../shared/words.ts'
import { current, edit, keyName, localAI, sounds, notify, post, select, setApp, subscribe, useApp, useReference } from './client.ts'
import { player } from './player.ts'
import { openSettings } from './settings.tsx'

export const useLocal = () => useSyncExternalStore(subscribe, localAI)
const ask = (what: string, body = {}) => post(`/api/local/${what}`, body).catch(e => notify(e.message, true))
export const gigs = (n: number) => n < 1e9 ? `${Math.round(n / 1e6)} MB` : `${(n / 1e9).toFixed(1)} GB`

/** The model that suits this computer best. */
export const bestModel = (s: LocalState | null, role: Role) => LOCAL_MODELS.find(m => m.role === role && s?.models.find(x => x.id === m.id)?.best)
/** Getting a model, wherever it is offered. A stopped download carries on from where it was. */
export function GetModel({ m, primary }: { m: LocalModel; primary?: boolean }) {
  const x = useLocal()?.models.find(x => x.id === m.id)
  if (!x || x.ready) return null
  return x.percent !== null ? <button onClick={() => ask('pause', { id: m.id })}>{x.percent < 99 ? `Pause at ${x.percent}%` : 'Checking'}</button>
    : <button className={primary ? 'primary' : ''} onClick={() => ask('get', { id: m.id })}><Download />{x.part ? 'Continue' : 'Download'} {gigs(m.size - x.part)}</button>
}
function Models({ role, chosen, pick }: { role: Role; chosen: string; pick: (id: string) => void }) {
  const s = useLocal(), [sure, setSure] = useState('')
  if (!s) return null
  const list = LOCAL_MODELS.filter(m => m.role === role), ready = list.filter(m => s.models.find(x => x.id === m.id)?.ready), used = modelFor(s, role, chosen)
  return <>{list.map(m => { const x = s.models.find(x => x.id === m.id)!; return <div className="setting model" key={m.id}>
    <span>{m.name}<small>{m.about}. {x.fits ? `Uses about ${gigs(m.memory)} of memory while it works` : `May be too large for this computer: needs ${gigs(m.memory)} of memory`}{x.best ? '. Recommended here' : ''}</small></span>
    {x.ready ? sure === m.id ? <><button onClick={() => setSure('')}>Cancel</button><button className="danger" onClick={() => { setSure(''); void ask('remove', { id: m.id }) }}>Delete</button></>
      : <>{s.loaded === m.id && <em>In memory</em>}<button className="icon" aria-label={`Delete ${m.name}`} title={`Delete, to free ${gigs(m.size)}`} onClick={() => setSure(m.id)}><Trash2 /></button></> : <GetModel m={m} />}</div> })}
    {ready.length > 1 && <label className="setting"><span>Use</span><select value={used?.id} onChange={e => pick(e.target.value)}>{ready.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}</>
}
export function LocalSettings() {
  const app = useApp(), s = useLocal()
  return <>
    <p className="hint">These models run on this computer. They cost nothing, work offline and send nothing anywhere. Only one is in memory at a time, and it leaves after 5 quiet minutes or when an export starts.</p>
    <h4>Captions and transcripts</h4>
    <Models role="listen" chosen={app.localListener} pick={id => setApp({ localListener: id })} />
    <h4>Small text jobs</h4>
    <Models role="write" chosen={app.localWriter} pick={id => setApp({ localWriter: id })} />
    <label className="setting"><span>Let Claude and ChatGPT hand small jobs to it</span><input type="checkbox" checked={app.localHelp} onChange={e => setApp({ localHelp: e.target.checked })} /></label>
    <p className="hint">They keep the thinking and give it the dull work, such as tidying a transcript. That saves some of your plan.</p>
    {s?.loaded && !s.job && <div className="setting"><span>{LOCAL_MODELS.find(m => m.id === s.loaded)?.name} is in memory</span><button onClick={() => ask('unload')}>Free the memory now</button></div>}
  </>
}
/** What the local AI is doing, wherever there is room to say so. */
export function LocalJob() {
  const own = useLocal()?.job, watching = useReference().job, job = own ?? watching
  return job ? <p className="hint job" role="status"><LoaderCircle className="spin" />{job.label}{job.percent !== null && `, ${job.percent}%`}</p> : null
}

/** Shown before the local model can be the whole assistant. */
export function LocalWarning({ close, go }: { close: () => void; go: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current!.showModal(), [])
  return <dialog ref={ref} className="ask" onClose={close}><div className="sheet"><h2><CircleAlert />The local AI is a weak assistant</h2>
    <p>Claude and ChatGPT are much, much smarter. The local model can do simple single edits, like adding text or moving a clip. It can't see your video, build scenes or make sounds and pictures, and it will get things wrong.</p>
    <p>It works best as a helper: keep Claude or ChatGPT here, and they hand it the small jobs by themselves.</p>
    <footer><button onClick={go}>Use it anyway</button><button className="primary" autoFocus onClick={() => ref.current!.close()}>Keep my assistant</button></footer></div></dialog>
}
export function LocalGate() {
  const s = useLocal(), m = LOCAL_MODELS.find(m => m.role === 'write' && s?.models.find(x => x.id === m.id)?.best)
  return m ? <div className="gate"><h3>Download the local model</h3><p>{m.name} runs on this computer, with no account. It only manages simple edits, so use Claude or ChatGPT for real work.</p><div className="acts"><GetModel m={m} primary /><button onClick={() => openSettings('local')}>See all models</button></div></div> : null
}

let listening = false
async function listen(language = '') {
  if (listening) return
  listening = true
  try { const again = current()!.project.layers.some(l => l.type === 'captions'), { id, words, from } = await post<{ id: string; words: number; from: string[] }>('/api/captions', { language }); select(id); notify(`${again ? 'Updated the captions' : 'Added captions'}: ${words} words from ${from.length > 3 ? `${from.length} files` : from.join(' and ')}.${again ? ` ${keyName('Z')} brings the old ones back.` : ' Correct them in the right panel.'}`) }
  catch (e) { notify((e as Error).message, true) } finally { listening = false }
}
export function CaptionsButton() {
  const s = useLocal(), app = useApp()
  const go = () => {
    const there = current()!.project.layers.find(l => l.type === 'captions')
    // Speech was added, moved or removed since, so they are out of date.
    if (there?.type === 'captions' && there.heard === spokenKey(current()!.project, sounds()?.library ?? [])) { select(there.id); return notify('The captions already match your audio. Change them in the right panel.') }
    if (s && !modelFor(s, 'listen', app.localListener)) { openSettings('local'); return notify('Download a model for captions first. It listens on this computer, for free.') }
    void listen()
  }
  return <button onClick={go} disabled={!!s?.job} title="Listen to the video and add captions, timed to each word"><CaptionsIcon />Captions</button>
}
const LANGUAGES = [['', 'Recognize the language'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['pt', 'Portuguese'], ['it', 'Italian'], ['nl', 'Dutch'], ['pl', 'Polish'], ['tr', 'Turkish'], ['ru', 'Russian'], ['uk', 'Ukrainian'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese']]
export const CAPTION_STYLES = CAPTION_LOOKS.map(v => ({ v, label: { plain: 'No highlight', color: 'Color', pop: 'Color and size', box: 'Box', spring: 'Springs in', shake: 'Shakes' }[v] }))
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`

function Line({ l, at, text }: { l: LayerOf<'captions'>; at: number; text: string }) {
  const [s, setS] = useState(text), last = useRef(() => {})
  useEffect(() => setS(text), [text])
  const save = () => { if (s.trim() !== text) void edit([{ op: 'caption_text', id: l.id, at, text: s }], 'Correct a caption') }
  last.current = save
  // Choosing something else takes the panel away before the box can say it was left.
  useEffect(() => () => last.current(), [])
  return <li><button className="icon" title="Go there" aria-label={`Go to ${clock(at)}`} onClick={() => player.seek(at + 0.02)}>{clock(at)}</button><input aria-label={`Caption at ${clock(at)}`} value={s} onChange={e => setS(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') save() }} /></li>
}
/** Every caption as a line that can be corrected. */
export function CaptionLines({ l }: { l: LayerOf<'captions'> }) {
  const [language, setLanguage] = useState(''), s = useLocal(), shift = l.start - l.trim, lines = groups(l.words, l.perCaption)
  return <details className="group" open><summary>What is said</summary>
    {!lines.length && <p className="hint">Nothing yet. Press Listen to fill it in.</p>}
    <ol className="lines">{lines.map(g => <Line key={g[0].start} l={l} at={g[0].start + shift} text={g.map(w => w.text).join(' ')} />)}</ol>
    <p className="hint">Listen again after you cut or add footage. It replaces the words, including your corrections.</p>
    <div className="again"><select aria-label="Language" value={language} onChange={e => setLanguage(e.target.value)}>{LANGUAGES.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select>
      <button disabled={!!s?.job} onClick={() => void listen(language)}><RotateCw />{lines.length ? 'Listen again' : 'Listen'}</button></div><LocalJob /></details>
}
