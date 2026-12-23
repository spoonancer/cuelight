import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AudioLines, KeyRound, Library, LoaderCircle, Mic, Music, Pause, Play, Plus, Search, Trash2, Upload, X } from 'lucide-react'
import { CODE_SECONDS, EFFECT_MODELS, estimate, letters, MAKERS, modelFor, MUSIC_MODELS, remaining, savedMatch, searchSounds, type Maker as Who, type SavedSound, type SoundKind, type SoundPrefs, type SoundRequest, type SoundState } from '../../shared/sound.ts'
import { bestModel, GetModel, useLocal } from './local.tsx'
import { importFiles, notify, placeAsset, post, sounds, subscribe, useApp, useView } from './client.ts'
import { LOCAL_MODELS } from '../../shared/local.ts'
import { mediaUrl, player } from './player.ts'
import { clock } from './timeline.tsx'

export type SoundTab = SoundKind | 'library' | 'account'
const TABS: [SoundTab, string, typeof Music][] = [['effect', 'Sound effect', AudioLines], ['music', 'Music', Music], ['speech', 'Voiceover', Mic], ['library', 'Library', Library], ['account', 'Account', KeyRound]]
const n = (x: number) => Math.round(x).toLocaleString()
export const useSound = () => useSyncExternalStore(subscribe, sounds)
export const openSound = (tab: SoundTab) => dispatchEvent(new CustomEvent('sound', { detail: tab }))
export const uploadSound = async (files: File[]) => { const at = player.time; for (const a of await importFiles(files)) await placeAsset(a, at) }
const AUDIO = 'audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.aif,.aiff,.wma,.caf'
const setPrefs = (p: Partial<SoundPrefs>) => post('/api/sound/prefs', p).catch(e => notify(e.message, true))

/** Shortcuts beside the timeline's other building blocks. */
export function SoundButtons() {
  return <><h2>Media</h2><div className="kinds two">
    <label className="button"><Upload />Upload<input type="file" multiple hidden accept="image/*,audio/*,video/*,.mkv,.glb,.cube" onChange={e => { void uploadSound([...e.target.files ?? []]); e.target.value = '' }} /></label>
    <button onClick={() => openSound('effect')}><AudioLines />Effect</button><button onClick={() => openSound('music')}><Music />Music</button><button onClick={() => openSound('speech')}><Mic />Voiceover</button>
    <button className="across" onClick={() => openSound('library')}><Library />Sound library</button>
  </div></>
}

function Credits({ s, cost = 0 }: { s: SoundState; cost?: number }) {
  const left = remaining(s)
  if (left === null || !s.limit) return <p className="hint">Credits left can't be shown, because this key isn't allowed to read them. Turn on User access for the key in ElevenLabs.</p>
  const used = s.used! / s.limit * 100, next = Math.min(100 - used, cost / s.limit * 100)
  return <div className="credits"><div className="bar" role="meter" aria-label="ElevenLabs credits used" aria-valuemin={0} aria-valuemax={s.limit} aria-valuenow={s.used!}><i style={{ width: `${used}%` }} /><b style={{ width: `${next}%` }} /></div>
    <p><strong>{n(left)}</strong> of {n(s.limit)} credits left{s.resetsAt && <span>, resets {new Date(s.resetsAt * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>}</p></div>
}

/** One preview plays at a time. */
function useListen() {
  const audio = useRef<HTMLAudioElement | null>(null), [on, setOn] = useState('')
  const stop = () => { audio.current?.pause(); audio.current = null; setOn('') }
  useEffect(() => () => audio.current?.pause(), [])
  return { on, listen: (id: string, url: string) => { if (on === id) return stop(); stop(); const a = audio.current = new Audio(url); setOn(id); a.onended = () => setOn(''); a.play().catch(() => { setOn(''); notify('That sound could not be played.', true) }) } }
}

function Voices({ s }: { s: SoundState }) {
  const [find, setFind] = useState(''), { on, listen } = useListen()
  const list = s.voices.filter(v => `${v.name} ${v.detail}`.toLowerCase().includes(find.toLowerCase().trim()))
  if (!s.voices.length) return <p className="hint">{s.missing.includes('Voices') ? 'This key isn\'t allowed to list your voices. Turn on Voices access for it in ElevenLabs.' : 'This account has no voices yet. Add some in ElevenLabs, then press Refresh under Account.'}</p>
  return <div className="voices"><label className="find"><Search /><input aria-label="Search voices" placeholder={`Search ${s.voices.length} voices`} value={find} onChange={e => setFind(e.target.value)} /></label>
    <div role="radiogroup" aria-label="Voice">{list.map(v => <div key={v.id} className={v.id === s.prefs.voice ? 'voice on' : 'voice'}>
      <label><input type="radio" name="voice" checked={v.id === s.prefs.voice} onChange={() => setPrefs({ voice: v.id })} /><span>{v.name}</span><small>{v.detail}</small></label>
      {v.preview && <button className="icon" aria-label={on === v.id ? `Stop ${v.name}` : `Hear ${v.name}`} title={on === v.id ? 'Stop' : 'Hear this voice (free)'} onClick={() => listen(v.id, v.preview)}>{on === v.id ? <Pause /> : <Play />}</button>}</div>)}
      {!list.length && <p className="hint">No voices match "{find}".</p>}</div></div>
}

function KeyForm({ s }: { s: SoundState }) {
  const [key, setKey] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  return <form className="keyform" onSubmit={async e => {
    e.preventDefault(); setBusy(true); setError('')
    try { await post('/api/sound/key', { key }); setKey('') } catch (x) { setError((x as Error).message) } finally { setBusy(false) }
  }}>
    <label className="field"><span>{s.account === 'ready' ? 'Replace the API key' : 'ElevenLabs API key'}</span><input type="password" autoComplete="off" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} placeholder="Paste your key" /></label>
    <button className={s.account === 'ready' ? '' : 'primary'} disabled={busy || !key.trim()}>{busy ? 'Checking' : 'Connect'}</button>
    {error && <p className="bad" role="alert">{error}</p>}
  </form>
}

/** What is used unless something else is asked for. The same choices as in the Sound window. */
function Defaults({ s }: { s: SoundState }) {
  const cost = (r: number) => r === 1 ? '' : `, ${Math.round(r * 100) / 100}× credits`, speech = s.models.find(m => m.id === s.prefs.speechModel)
  const rows = [['effectModel', 'Sound effects model', EFFECT_MODELS], ['musicModel', 'Music model', MUSIC_MODELS], ['speechModel', 'Voiceover model', s.models.map(m => ({ id: m.id, name: m.name + cost(m.rate) }))]] as const
  return <><h3>Defaults</h3><p className="hint">Used by you and the assistant, unless you ask it for something else. Changing one in the Sound window changes it here too.</p>
    {rows.map(([key, label, list]) => <label key={key} className="setting"><span>{label}</span><select value={s.prefs[key]} onChange={e => setPrefs({ [key]: e.target.value })}>{list.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>)}
    {speech?.description && <p className="hint">{speech.description}</p>}
    <h4>Voice</h4><Voices s={s} /></>
}

export function Account({ s }: { s: SoundState }) {
  const [cap, setCap] = useState(String(s.prefs.cap))
  if (s.account !== 'ready') return <div className="pane"><h3>Connect ElevenLabs</h3>
    <p>Generated sound uses your own ElevenLabs account and its credits. Create a key in ElevenLabs under Developers &gt; API Keys, and allow Text to Speech, Sound Effects, Music, Voices, Models and User.</p>
    {s.account === 'error' && <p className="bad" role="alert">{s.error} <button onClick={() => post('/api/sound/refresh').catch(e => notify(e.message, true))}>Try again</button></p>}
    <KeyForm s={s} />
    {s.account === 'error' && <button onClick={() => post('/api/sound/forget')}>Remove the saved key</button>}
    <p className="hint">Your key is encrypted by your computer and only ever sent to ElevenLabs. The assistant can't see it.</p></div>
  return <div className="pane">
    <div className="connected"><div><h3>ElevenLabs is connected</h3><p className="hint">Key ending in {s.keyEnd}{s.tier && `, ${s.tier.replaceAll('_', ' ')} plan`}</p></div><button onClick={() => post('/api/sound/refresh').then(() => notify('Updated credits, voices and models.')).catch(e => notify(e.message, true))}>Refresh</button><button onClick={() => post('/api/sound/forget')}>Remove key</button></div>
    <Credits s={s} />
    <p className="hint">{s.saved === 'system' ? 'The key is encrypted on this computer using its built-in protected storage.' : 'This key is only kept until Cuelight closes, because protected storage isn\'t available here. The installed app can remember it.'}</p>
    {s.missing.length > 0 && <p className="hint">This key has no access to: {s.missing.join(', ')}.</p>}
    <Defaults s={s} />
    <h3>Assistant</h3>
    <label className="check"><input type="checkbox" checked={s.prefs.autoEffects} onChange={e => setPrefs({ autoEffects: e.target.checked })} />Add sound effects to scenes it builds</label>
    <label className="field short"><span>Most credits it can use for one request</span><input type="number" min={0} step={500} value={cap} onChange={e => setCap(e.target.value)} onBlur={() => { if (cap.trim() && +cap >= 0) void setPrefs({ cap: +cap }); else setCap(String(s.prefs.cap)) }} /></label>
    <KeyForm s={s} /></div>
}

type Made = { name: string; assetId: string; seconds: number; credits?: number }
const COPY = {
  effect: { label: 'Describe the sound', hint: 'Heavy wooden door creaks open slowly, then clicks shut', max: 450 },
  music: { label: 'Describe the music', hint: 'Warm lo-fi beat with soft keys and vinyl crackle, relaxed, 80 BPM', max: 4000 },
  speech: { label: 'Words to speak', hint: 'It started as a joke. By midnight, it was a product.', max: 100000 },
}

/** Who makes it: what was chosen last, or else whatever is already set up. */
function useMaker(s: SoundState, kind: SoundKind): Who { const { provider } = useApp(); return kind === 'speech' ? 'elevenlabs' : s.prefs.maker || (s.account === 'ready' || s.account === 'checking' ? 'elevenlabs' : provider === 'other' ? 'claude' : provider) }
const ABOUT: Record<Who, string> = {
  elevenlabs: '', claude: 'Uses a little of your Claude plan, with the model chosen in the Assistant panel.', chatgpt: 'Uses a little of your ChatGPT plan, with the model chosen in the Assistant panel.',
  local: 'Runs on this computer and uses no plan. Its sounds are simpler than Claude\'s or ChatGPT\'s.',
}
function MadeBy({ who }: { who: Who }) {
  return <label className="field"><span>Made by</span><select value={who} onChange={e => setPrefs({ maker: e.target.value as Who })}>{MAKERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
}
function Maker({ s, kind }: { s: SoundState; kind: SoundKind }) {
  const who = useMaker(s, kind), code = who !== 'elevenlabs', local = useLocal(), missing = who === 'local' && !local?.models.some(m => m.ready && LOCAL_MODELS.find(x => x.id === m.id)?.role === 'write'), by = who === 'local' ? 'the local model' : MAKERS.find(m => m[0] === who)![1]
  const { project: p } = useView()!, [text, setText] = useState(''), [seconds, setSeconds] = useState(kind === 'music' ? Math.min(code ? CODE_SECONDS : 600, Math.max(3, Math.round(p.settings.duration))) : 2), [own, setAuto] = useState<boolean | null>(null), [loop, setLoop] = useState(false), [vocals, setVocals] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [made, setMade] = useState<Made | null>(null), { on, listen } = useListen()
  const auto = own ?? code, most = code ? CODE_SECONDS : kind === 'music' ? 600 : 30
  const c = COPY[kind], speech = kind === 'speech', key = kind === 'effect' ? 'effectModel' : kind === 'music' ? 'musicModel' : 'speechModel'
  const req: SoundRequest = { kind, text, seconds: speech || (kind === 'effect' && auto) ? undefined : seconds, loop, instrumental: !vocals }
  const cost = estimate(s, req), left = remaining(s), model = s.models.find(m => m.id === modelFor(s, req)), over = speech && model ? letters(text) > model.maxText : false, short = !code && left !== null && cost.credits > left
  const models = speech ? s.models : kind === 'music' ? MUSIC_MODELS : EFFECT_MODELS, ready = !!text.trim() && !over && !short && !busy && (speech ? !!s.prefs.voice : seconds >= (kind === 'music' ? 3 : 0.5) && (seconds <= most || (auto && kind === 'effect'))) && !missing
  const go = async () => {
    setBusy(true); setError(''); setMade(null)
    const at = Math.round(player.time * 100) / 100, what = kind === 'effect' ? 'sound effect' : kind === 'music' ? 'music' : 'voiceover'
    const places = [{ start: at, volume: kind === 'music' ? 0.4 : 1, fadeOut: kind === 'music' ? 1.5 : 0 }], label = `Add ${what}`
    try { const r = await (code ? post<{ sounds: Made[] }>('/api/sound/compose', { ...req, maker: who, label, at: places }) : post<{ sounds: Made[] }>('/api/sound/generate', { label, items: [{ ...req, at: places }] })); setMade(r.sounds[0]) }
    catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const had = !code && text.trim() && !made && !busy ? savedMatch(s, req) : undefined, asset = made && p.assets.find(a => a.id === made.assetId)
  return <div className="pane">
    <label className="field"><span>{c.label}</span><textarea rows={speech ? 5 : 3} maxLength={c.max} placeholder={c.hint} value={text} onChange={e => setText(e.target.value)} /></label>
    <div className="fields">
      {!speech && <MadeBy who={who} />}
      {!code && <label className="field"><span>Model</span><select value={s.prefs[key]} onChange={e => setPrefs({ [key]: e.target.value })}>{models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
      {!speech && <label className="field"><span>Length (s)</span><input type="number" min={kind === 'music' ? 3 : 0.5} max={most} step={kind === 'music' ? 1 : 0.5} disabled={auto && kind === 'effect'} value={seconds} onChange={e => setSeconds(+e.target.value)} /></label>}
      {kind === 'effect' && <><label className="check"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} />Let {by} choose the length</label><label className="check"><input type="checkbox" checked={loop} onChange={e => setLoop(e.target.checked)} />Loops smoothly, for backgrounds</label></>}
      {kind === 'music' && !code && <label className="check"><input type="checkbox" checked={vocals} onChange={e => setVocals(e.target.checked)} />Allow singing</label>}
      {speech && <p className={over ? 'bad count' : 'hint count'}>{letters(text).toLocaleString()}{model && ` of ${model.maxText.toLocaleString()}`} characters</p>}
    </div>
    {speech && <Voices s={s} />}
    {code ? <p className="hint">Built with code, so it uses no ElevenLabs credits. Good for {kind === 'music' ? 'simple tunes and backgrounds, but not for singing or real instruments' : 'clicks, pops, whooshes, chimes and alerts, but not for lifelike sounds such as rain or a crowd'}. {ABOUT[who]}</p> : <Credits s={s} cost={text.trim() || !speech ? cost.credits : 0} />}
    {missing && <div className="made"><p>This needs a model on your computer.</p>{bestModel(local, 'write') && <GetModel m={bestModel(local, 'write')!} primary />}</div>}
    <div className="go"><p role="status">{busy ? `${code ? `${by[0].toUpperCase()}${by.slice(1)} is making it` : 'Generating'}. You can close this and keep editing.` : code ? seconds > most && !(auto && kind === 'effect') ? `Up to ${most} seconds with ${by}.` : 'No credits needed' : speech && !text.trim() ? 'Write something to see what it will cost.' : <><strong>{cost.exact ? '' : 'About '}{n(cost.credits)} credits</strong>{left !== null && (short ? ', more than you have left' : `, leaving ${n(left - cost.credits)}`)}</>}</p>
      <button className="primary" disabled={!ready} onClick={go}>{busy && <LoaderCircle className="spin" />}{busy ? 'Generating' : 'Generate'}</button></div>
    {had && <div className="made" role="status"><p>You already have this one in your library.</p><button onClick={() => placeSaved(had).then(() => notify(`Added ${had.name}. No credits used.`)).catch(e => notify(e.message, true))}>Use it for free</button></div>}
    {error && <p className="bad" role="alert">{error}</p>}
    {made && <div className="made" role="status"><button className="icon" aria-label={on ? 'Stop' : 'Play'} disabled={!asset} onClick={() => listen(made.assetId, mediaUrl(asset!.file))}>{on ? <Pause /> : <Play />}</button><p>Added to the timeline, {clock(made.seconds)} long. {made.credits ? `Used ${n(made.credits)} credits` : 'No credits used'}.</p></div>}
  </div>
}

const FILTERS = [['', 'All'], ['effect', 'Effects'], ['music', 'Music'], ['speech', 'Voiceovers'], ['other', 'Your own']] as const
const placeSaved = (x: SavedSound) => post('/api/sound/place', { label: `Add ${x.name}`, items: [{ id: x.id, at: [{ start: Math.round(player.time * 100) / 100, volume: x.kind === 'music' ? 0.4 : 1, fadeOut: x.kind === 'music' ? 1.5 : 0 }] }] })
/** Every sound kept from any project. Using one is free and doesn't need a key. */
function Saved({ s }: { s: SoundState }) {
  const [find, setFind] = useState(''), [kind, setKind] = useState<string>(''), [sure, setSure] = useState(''), [busy, setBusy] = useState(''), { on, listen } = useListen()
  const list = searchSounds(s.library, find).filter(x => !kind || x.kind === kind)
  const run = async (x: SavedSound, go: () => Promise<unknown>, said: string) => { setBusy(x.id); try { await go(); notify(said) } catch (e) { notify((e as Error).message, true) } finally { setBusy(''); setSure('') } }
  if (!s.library.length) return <div className="pane"><p>Sounds you generate are kept here, so you can use them in any video without spending credits again. You can also save a sound from a project's files.</p></div>
  return <div className="pane"><div className="voices soundshelf">
    <div className="findrow"><label className="find"><Search /><input aria-label="Search the library" placeholder={`Search ${s.library.length} ${s.library.length === 1 ? 'sound' : 'sounds'}`} value={find} onChange={e => setFind(e.target.value)} /></label>
      <select aria-label="Kind of sound" value={kind} onChange={e => setKind(e.target.value)}>{FILTERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></div>
    <div role="list" className="soundlist">{list.map(x => <div key={x.id} role="listitem" className="voice">
      <button className="icon" aria-label={on === x.id ? `Stop ${x.name}` : `Hear ${x.name}`} title={on === x.id ? 'Stop' : 'Hear it'} onClick={() => listen(x.id, `/library/${x.id}`)}>{on === x.id ? <Pause /> : <Play />}</button>
      {sure === x.id ? <><p>Delete it for good? Videos that use it keep it.</p><button onClick={() => setSure('')}>Cancel</button><button className="danger" disabled={busy === x.id} onClick={() => run(x, () => post('/api/sound/unsave', { id: x.id }), `Deleted ${x.name} from the library.`)}>Delete</button></>
        : <><p title={x.text}><span>{x.name}</span><small>{x.text !== x.name && x.text}</small></p><small className="howlong">{clock(x.seconds)}</small>
          <button className="icon" aria-label={`Add ${x.name} at the playhead`} title="Add at the playhead" disabled={busy === x.id} onClick={() => run(x, () => placeSaved(x), `Added ${x.name} at ${clock(player.time)}.`)}><Plus /></button>
          <button className="icon" aria-label={`Delete ${x.name} from the library`} title="Delete from the library" onClick={() => setSure(x.id)}><Trash2 /></button></>}</div>)}
      {!list.length && <p className="hint">No sounds match.</p>}</div></div>
    <p className="hint">Using a sound from here is free. The assistant looks here before it generates anything.</p></div>
}

export function SoundDialog({ tab, setTab, close }: { tab: SoundTab; setTab: (t: SoundTab) => void; close: () => void }) {
  const s = useSound(), said = useView()?.notice, ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { player.pause(); ref.current!.showModal() }, [])
  const making = tab !== 'account' && tab !== 'library', { provider } = useApp(), who = s?.prefs.maker || (s?.account === 'none' || s?.account === 'error' ? provider : 'elevenlabs')
  const need = !!s && making && s.account !== 'ready' && (tab === 'speech' || who === 'elevenlabs')
  return <dialog ref={ref} className="sound" onClose={close} onClick={e => { if (e.target === ref.current) ref.current!.close() }}><div className="sheet">
    <header><h2>Sound</h2><button className="icon" aria-label="Close" onClick={() => ref.current!.close()}><X /></button></header>
    <nav>{TABS.map(([id, name, Icon]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}><Icon />{name}</button>)}</nav>
    {!s ? null : tab === 'library' ? <Saved s={s} /> : need && s.account === 'checking' ? <p className="hint">Connecting to ElevenLabs</p> : need || tab === 'account' ? <>{need && tab !== 'speech' && <div className="pane"><div className="fields"><MadeBy who="elevenlabs" /></div><p className="hint">Or choose Claude, ChatGPT or the local model, which need no key.</p></div>}<Account s={s} key={s.account} /></> : <Maker s={s} kind={tab as SoundKind} key={tab} />}
    {said && <p className={said.bad ? 'bad' : 'hint'} role="status">{said.text}</p>}
  </div></dialog>
}
