import { useEffect, useRef, useState } from 'react'
import { AppWindow, Circle, LoaderCircle, Monitor, Pause, Play, RotateCcw, Square, X } from 'lucide-react'
import { followClicks, onPicture, pointer, type Log } from '../../shared/record.ts'
import type { Edit } from '../../shared/edits.ts'
import { current, edit, importFiles, notify, post, select } from './client.ts'
import { player } from './player.ts'
import { clock } from './timeline.tsx'

export const openRecorder = () => dispatchEvent(new Event('record'))
type Source = { id: string; kind: 'screen' | 'window'; name: string; thumb: string; icon: string }
type Found = { desktop: boolean; blocked?: boolean; pointer?: boolean; sources: Source[] }
type Look = 'clean' | 'exact'
type Options = { mic: boolean; sound: boolean; pointer: Look; follow: boolean }
type State = { phase: 'count' | 'on' | 'paused' | 'saving'; count: number; seconds: number }

/** One recording at a time, kept outside React because the window is out of sight while it runs. */
let live: { stop(keep: boolean): void; pause(): void } | null = null
const line = new BroadcastChannel('cuelight-recorder')
line.onmessage = e => { if (e.data?.say) command(e.data.say) }
export function command(what: string) { if (!live) { if (what === 'open') openRecorder(); return } if (what === 'pause') live.pause(); else live.stop(what !== 'cancel') }

async function record(source: Source | null, clean: boolean, o: Options, tell: (s: State | null) => void) {
  const at = player.time, desktop = !!source
  let screen: MediaStream | null = null, mic: MediaStream | null = null, audio: AudioContext | null = null
  const release = () => { for (const s of [screen, mic]) s?.getTracks().forEach(t => t.stop()); void audio?.close() }
  const say = (s: State | null) => { tell(s); line.postMessage({ state: s }) }
  try {
    if (desktop && !(await post<{ ok: boolean }>('/api/record/start', { id: source.id })).ok) throw new Error('That window has been closed. Choose another one.')
    const want = (sound: boolean) => navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 } }, audio: sound })
    screen = await want(o.sound).catch(e => { if (!desktop || !o.sound) throw e; notify('The computer\'s sound could not be recorded, so this recording has none.', true); return want(false) })
    if (o.mic) mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true } }).catch(() => { notify('The microphone is blocked, so your voice is not being recorded.', true); return null })
  } catch (e) {
    release(); if (desktop) await post('/api/record/stop').catch(() => {})
    say(null)
    const m = e as DOMException
    if (m.name === 'NotAllowedError' && !desktop) return
    return notify(m.name === 'NotAllowedError' || m.name === 'NotReadableError' || m.name === 'AbortError' ? 'The screen could not be recorded. Check that Cuelight is allowed to under your system\'s privacy settings.' : m.message, true)
  }
  try {
  const tracks = [...screen.getVideoTracks()], heard = [screen, mic].filter(s => s?.getAudioTracks().length) as MediaStream[]
  if (heard.length) { audio = new AudioContext({ sampleRate: 48000 }); const mix = audio.createMediaStreamDestination(); for (const s of heard) audio.createMediaStreamSource(s).connect(mix); tracks.push(...mix.stream.getAudioTracks()) }
  // The picture's own detail matters more than motion for text on a screen.
  for (const t of screen.getVideoTracks()) t.contentHint = 'detail'
  const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t))
  // A sharp screen has several times the pixels of an ordinary one, and needs more room to stay sharp.
  const { width = 1920, height = 1080 } = screen.getVideoTracks()[0].getSettings()
  const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: type, videoBitsPerSecond: Math.round(24e6 * Math.min(3, Math.max(1, width * height / 2.1e6))) }), parts: Blob[] = []
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data) }
  /** Stretches of real time that are in the recording, as clock times. */
  const spans: [number, number][] = []
  const length = () => spans.reduce((n, [a, b]) => n + Math.min(b, Date.now()) - a, 0) / 1000
  const when = (t: number) => { let sum = 0; for (const [a, b] of spans) { if (t < a) return null; if (t <= b) return (sum + t - a) / 1000; sum += b - a } return null }
  let count = 3, ended = false, ticker = 0
  const phase = (): State['phase'] => rec.state === 'paused' ? 'paused' : 'on'
  const stop = async (keep: boolean) => {
    if (ended) return
    ended = true; clearInterval(ticker); live = null
    const s = spans.at(-1); if (s && s[1] === Infinity) s[1] = Date.now()
    const finished = rec.state !== 'inactive' ? new Promise<void>(ok => { rec.onstop = () => ok(); rec.stop() }) : Promise.resolve()
    say({ phase: 'saving', count: 0, seconds: length() })
    await finished; release()
    const log = desktop ? await post<Log>('/api/record/stop').catch((): Log => ({ mouse: [], areas: [] })) : { mouse: [], areas: [] }
    line.postMessage({ state: null })
    try { if (keep && parts.length && spans.length) await place(new File(parts, `${name(source)}.${rec.mimeType.includes('mp4') ? 'mp4' : 'webm'}`), log, when, at, clean, o) } catch (e) { notify((e as Error).message, true) } finally { tell(null) }
  }
  live = { stop: k => void stop(k), pause: () => {
    if (rec.state === 'recording') { rec.pause(); spans.at(-1)![1] = Date.now() } else if (rec.state === 'paused') { rec.resume(); spans.push([Date.now(), Infinity]) }
    say({ phase: phase(), count: 0, seconds: length() })
  } }
  screen.getVideoTracks()[0].addEventListener('ended', () => void stop(true))
  say({ phase: 'count', count, seconds: 0 })
  ticker = window.setInterval(() => {
    if (count > 1) return say({ phase: 'count', count: --count, seconds: 0 })
    if (count === 1) { count = 0; clearInterval(ticker); rec.onstart = () => { spans.push([Date.now(), Infinity]) }; rec.start(1000); ticker = window.setInterval(() => say({ phase: phase(), count: 0, seconds: length() }), 250); say({ phase: 'on', count: 0, seconds: 0 }) }
  }, 800)
  } catch (e) {
    live = null; release(); if (desktop) await post('/api/record/stop').catch(() => {})
    say(null); notify(`The recording could not start. ${(e as Error).message}`, true)
  }
}
const name = (s: Source | null) => (s ? s.name : 'Screen recording').replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 60) || 'Screen recording'

/** Puts the recording on the timeline with its own mouse on top, each move of which can be changed. */
async function place(file: File, log: Log, when: (t: number) => number | null, at: number, clean: boolean, o: Options) {
  const [a] = await importFiles([file]), p = current()?.project
  if (!a || !p) return
  const start = Math.round(at * 100) / 100, { width: W, height: H } = p.settings, k = Math.min(W * 0.86 / (a.width ?? 1920), H * 0.86 / (a.height ?? 1080)), box = { x: W / 2, y: H / 2, w: Math.round((a.width ?? 1920) * k), h: Math.round((a.height ?? 1080) * k) }
  const long = Math.max(0.1, a.duration ?? 1), tag = Math.random().toString(36).slice(2, 7), id = `recording-${tag}`, title = a.name.replace(/\.\w+$/, '')
  const edits: Edit[] = [{ op: 'add_layer', layer: { id, type: 'video', name: title, assetId: a.id, look: 'plain', ...box, start, duration: long } }]
  const samples = onPicture(log, box, when).filter(s => s[0] <= long)
  if (samples.length) {
    const m = pointer(samples, o.pointer)
    if (clean) edits.push({ op: 'add_layer', layer: { id: `mouse-${tag}`, type: 'cursor', name: 'Recorded mouse', start, duration: long, x: m.start[0], y: m.start[1], moves: m.moves, over: { id, ...box } } })
    if (o.follow) edits.push(...followClicks(p, m.clicks, start))
  }
  if (start + long > p.settings.duration) edits.push({ op: 'set_project', patch: { duration: Math.ceil((start + long) * 10) / 10 } })
  await edit(edits, 'Add screen recording'); player.seek(start); select(id)
  notify(samples.length && clean ? 'Recording added, with its mouse on a layer of its own.' : 'Recording added.')
}

const saved = (): Options => { const d = { mic: false, sound: false, pointer: 'clean' as Look, follow: false }; try { return { ...d, ...JSON.parse(localStorage.getItem('recorder') ?? '{}') } } catch { return d } }

export function RecordDialog({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), [found, setFound] = useState<Found | null>(null), [pick, setPick] = useState(''), [o, set] = useState(saved), [state, setState] = useState<State | null>(null), [starting, setStarting] = useState(false)
  const look = () => { setFound(null); void post<Found>('/api/record/sources').then(f => { setFound(f); setPick(x => f.sources.some(s => s.id === x) ? x : f.sources[0]?.id ?? '') }).catch(e => { notify(e.message, true); ref.current?.close() }) }
  useEffect(() => { player.pause(); ref.current!.showModal(); look() }, [])
  useEffect(() => localStorage.setItem('recorder', JSON.stringify(o)), [o])
  const go = () => { setStarting(true); void record(found!.desktop ? found!.sources.find(s => s.id === pick)! : null, !!found!.pointer, o, s => { setState(s); if (!s) { setStarting(false); ref.current?.close() } }) }
  const check = (k: 'mic' | 'sound' | 'follow', text: string) => <label className="check"><input type="checkbox" checked={o[k]} onChange={e => set({ ...o, [k]: e.target.checked })} />{text}</label>
  const group = (kind: Source['kind'], title: string) => { const list = found!.sources.filter(s => s.kind === kind); return !!list.length && <><h3>{title}</h3><div className="shelf" role="radiogroup" aria-label={title}>{list.map(s => <button key={s.id} role="radio" aria-checked={pick === s.id} title={s.name} onClick={() => setPick(s.id)} onDoubleClick={go}><span className="pic"><img alt="" src={s.thumb} /></span><span className="what">{s.icon ? <img alt="" src={s.icon} /> : s.kind === 'screen' ? <Monitor /> : <AppWindow />}{s.name}</span></button>)}</div></> }
  return <dialog ref={ref} className="record" onClose={close} onCancel={e => { if (starting) e.preventDefault() }}><div className="sheet">
    <header><h2>{state?.phase === 'saving' ? 'Saving the recording' : starting ? 'Recording' : 'Record your screen'}</h2>{!starting && <button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button>}</header>
    {starting ? <Controls s={state} say={command} />
      : !found ? <p className="hint" role="status"><LoaderCircle className="spin" /> Looking for windows</p>
        : found.blocked ? <><p>Your Mac hasn't allowed Cuelight to record the screen yet. Turn on Cuelight under Screen Recording in System Settings, then quit Cuelight and open it again.</p><footer><button onClick={look}>Check again</button><button className="primary" onClick={() => post('/api/record/settings').catch(e => notify(e.message, true))}>Open System Settings</button></footer></>
          : <>
            {found.desktop ? <div className="sources">{group('window', 'Windows')}{group('screen', 'Screens')}{!found.sources.length && <p className="hint">No windows are open. Open one, then look again.</p>}</div> : <p>Your browser will ask what to record. In the Cuelight app for Mac, the mouse is recorded separately so you can change it afterward.</p>}
            <div className="options">{check('mic', 'Record my voice')}{check('sound', 'Record the computer\'s sound')}
              {found.desktop && <>{check('follow', 'Zoom in where I click')}
                {found.pointer && <label className="field"><span>Mouse</span><select value={o.pointer} onChange={e => set({ ...o, pointer: e.target.value as Look })}><option value="clean">Smooth</option><option value="exact">Exactly as I moved it</option></select></label>}</>}</div>
            {found.desktop && <p className="hint">Cuelight steps aside while you record. Stop from the small bar, or with Control+Alt+R. Control+Alt+P pauses.</p>}
            <footer>{found.desktop && <button onClick={look}><RotateCcw />Look again</button>}<button className="primary" disabled={found.desktop && !pick} onClick={go}><Circle />Start recording</button></footer>
          </>}
  </div></dialog>
}
function Controls({ s, say }: { s: State | null; say: (what: string) => void }) {
  if (!s || s.phase === 'saving') return <div className="controls" role="status"><LoaderCircle className="spin" />{s ? 'Saving' : 'Starting'}</div>
  if (s.phase === 'count') return <div className="controls" role="status"><b className="count3">{s.count}</b><span>Get ready</span><button onClick={() => say('cancel')}>Cancel</button></div>
  return <div className="controls"><i className={s.phase === 'on' ? 'lamp on' : 'lamp'} /><span className="clock">{clock(s.seconds).slice(0, -3)}</span>
    <button className="icon" aria-label={s.phase === 'paused' ? 'Resume' : 'Pause'} title={s.phase === 'paused' ? 'Resume' : 'Pause'} onClick={() => say('pause')}>{s.phase === 'paused' ? <Play /> : <Pause />}</button>
    <button className="danger" onClick={() => say('stop')}><Square />Stop</button><button className="icon" aria-label="Throw away" title="Throw this recording away" onClick={() => say('cancel')}><X /></button></div>
}
/** The small window that floats above everything while recording. */
export function RecorderBar() {
  const [s, set] = useState<State | null>(null)
  useEffect(() => { document.documentElement.classList.add('floating'); const c = new BroadcastChannel('cuelight-recorder'); c.onmessage = e => { if ('state' in e.data) set(e.data.state) }; return () => c.close() }, [])
  return <div className="floatbar"><Controls s={s} say={what => line.postMessage({ say: what })} /></div>
}
