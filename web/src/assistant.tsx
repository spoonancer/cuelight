import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowUp, Check, Circle, CircleAlert, Download, LoaderCircle, LogIn, Play, RotateCcw, Square, X, Camera, Paperclip, Undo2 } from 'lucide-react'
import type { AssistantState, Limit, Part } from '../../server/assistant.ts'
import { chat, notify, post, setApp, subscribe, useApp, useGpt, undo, useView, type Talk } from './client.ts'
import type { Question } from '../../server/work.ts'
import { clock } from './timeline.tsx'
import { OtherApps } from './others.tsx'
import { player } from './player.ts'
import { Chips, Thumb, useChips } from './attach.tsx'
import { LocalGate, LocalWarning } from './local.tsx'

const IDEAS = ['Build a 15 second intro where a terminal opens, runs a command and the mouse closes it', 'Zoom in on what I have selected', 'Look at the whole video and tell me what feels slow']
const SIMPLE = ['Add a title that says Hello at the start', 'Make what I have selected bigger', 'Add captions']
const LEVEL: Record<string, string> = { none: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
const levelName = (l: string) => LEVEL[l] ?? l[0].toUpperCase() + l.slice(1)
const run = (path: string, body = {}) => post(`/api/assistant/${path}`, body).catch(e => notify(e.message, true))

/** The small part of Markdown that replies use. Everything is rendered as text, never as HTML. */
function rich(s: string): ReactNode[] {
  return s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((p, i) => p.startsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : p.startsWith('**') && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong> : p)
}
function PartView({ part }: { part: Part }) {
  if (part.kind === 'text') return <>{part.text.trim().split(/\n{2,}/).map((p, i) => <p key={i}>{rich(p)}</p>)}</>
  if (part.kind === 'file') return <div className="sent"><Thumb file={part.file} /><span>{part.file.name}</span></div>
  const { label, state } = part.step
  if (!label) return null
  return <div className={`step ${state}`}>{state === 'running' ? <LoaderCircle className="spin" /> : state === 'done' ? <Check /> : <X />}{label}</div>
}

function Account({ s }: { s: Talk }) {
  if (s.account === 'checking') return <p className="hint">Checking your sign-in</p>
  if (s.account === 'missing' && s.provider === 'chatgpt') return <div className="gate"><h3>The ChatGPT engine is missing</h3><p>Reinstall Cuelight to put it back.</p></div>
  if (s.account === 'missing') return <div className="gate">
    <h3>Set up Claude</h3>
    <p>This panel runs Claude Code, Anthropic's own program, with your own Claude plan. Cuelight downloads it once from Anthropic's official package. It's about 160 MB.</p>
    {s.detail && <p className="bad">{s.detail}</p>}
    <div className="acts"><button className="primary" disabled={s.setup != null} onClick={() => run('set-up')}><Download />{s.setup == null ? 'Set up Claude' : `Downloading ${s.setup}%`}</button></div>
  </div>
  if (s.provider === 'local') return <LocalGate />
  if (s.provider === 'chatgpt') return <div className="gate"><h3>{s.account === 'other' ? 'This account pays by use' : 'Sign in to edit with ChatGPT'}</h3><ChatGPTSignIn /></div>
  return <div className="gate">
    <h3>{s.account === 'other' ? 'Sign in with your Claude plan' : 'Sign in to edit with Claude'}</h3>
    <p>{s.account === 'other' ? 'Claude Code is signed in with an API key or another paid service. Cuelight only uses your Claude plan, so nothing will be sent until you switch.' : 'This panel runs Claude Code with your own Claude plan. It never uses an API key.'}</p>
    <p>Claude Code opens in a terminal window and takes you to the browser to sign in. Cuelight doesn't see your account details.</p>
    {s.detail && <p className="bad">{s.detail}</p>}
    <div className="acts"><button className="primary" onClick={() => run('sign-in')}><LogIn />Open sign-in</button><button onClick={() => run('check')}>Check again</button></div>
    {s.signingIn && <p className="hint" role="status">Waiting for you to finish signing in</p>}
  </div>
}
/** Connecting ChatGPT looks the same in the panel, in Settings and when making an image. */
export function ChatGPTSignIn() {
  const g = useGpt()
  const go = (path: string) => post(`/api/chatgpt/${path}`).catch(e => notify(e.message, true)), open = async () => { if (g?.signingIn) await go('cancel'); await go('sign-in') }
  useEffect(() => { if (g?.account === 'checking') void go('check') }, [])
  if (!g || g.account === 'checking') return <p className="hint">Checking your sign-in</p>
  if (g.account === 'missing') return <p className="bad">The ChatGPT engine is missing. Reinstall Cuelight to put it back.</p>
  if (g.account === 'plan') return <><p className="connected"><Check />Connected{g.detail && ` with your ${g.detail} plan`}</p><div className="acts"><button onClick={() => go('sign-out')}>Sign out</button></div></>
  return <><p>{g.account === 'other' ? 'Your ChatGPT workspace is billed for every request. Cuelight only uses the usage included in a plan, so nothing will be sent. Sign in with another account to use ChatGPT here.' : 'This panel uses your own ChatGPT plan, for editing and for making images. It never uses an API key.'}</p>
    <p>OpenAI's page opens in your browser for you to sign in. Cuelight doesn't see your account details.</p>
    {g.detail && <p className="bad">{g.detail}</p>}
    <div className="acts"><button className="primary" onClick={open}><LogIn />Open sign-in</button><button onClick={() => go('check')}>Check again</button></div>
    {g.signingIn && <p className="hint" role="status">Waiting for you to finish signing in</p>}</>
}
export function ModelPicker({ s }: { s: Talk }) {
  const m = s.models.find(m => m.id === s.model) ?? s.models[0], opts = (old: boolean) => s.models.filter(m => !!m.older === old).map(m => <option key={m.id} value={m.id}>{m.label}</option>), old = opts(true)
  if (!m) return null
  return <><select aria-label="Model" title="Model" value={m.id} onChange={e => run('model', { model: e.target.value })}>{opts(false)}{!!old.length && <optgroup label="Older models">{old}</optgroup>}</select>
    {!!m.levels.length && <select aria-label="Thinking level" title="Thinking level. Higher levels think longer and use more of your plan." value={m.levels.includes(s.effort) ? s.effort : ''} onChange={e => run('model', { model: m.id, effort: e.target.value || 'default' })}>
      <option value="">{m.standard ? `${levelName(m.standard)} thinking (default)` : 'Default thinking'}</option>{m.levels.map(l => <option key={l} value={l}>{levelName(l)} thinking</option>)}</select>}</>
}
const PROVIDERS = [['claude', 'Claude'], ['chatgpt', 'ChatGPT'], ['local', 'Local'], ['other', 'Other']] as const
type Provider = (typeof PROVIDERS)[number][0]
const called = (p: Provider) => p === 'chatgpt' ? 'ChatGPT' : p === 'local' ? 'the local model' : 'Claude'
export function ProviderSwitch() {
  const app = useApp(), s = useSyncExternalStore(subscribe, chat), [to, setTo] = useState<Provider | null>(null), [warn, setWarn] = useState(false)
  const choose = (id: Provider) => { if (app.provider === id) return; if (s?.busy) setTo(id); else setApp({ provider: id }) }
  return <><div className="switch" role="radiogroup" aria-label="Assistant">{PROVIDERS.map(([id, name]) => <button key={id} role="radio" aria-checked={app.provider === id} onClick={() => { if (id === 'local' && !app.localAssistant) setWarn(true); else choose(id) }}>{name}</button>)}</div>
    {warn && <LocalWarning close={() => setWarn(false)} go={() => { setWarn(false); setApp({ localAssistant: true }); choose('local') }} />}
    {to && s && <StopFirst who={called(s.provider)} act="Stop and switch" stay={() => setTo(null)} go={() => { setTo(null); setApp({ provider: to, stop: true } as object) }}>Switching to {to === 'other' ? 'another app' : called(to)} stops this request. What's been done so far stays in your video, and you can continue the rest from there.</StopFirst>}</>
}
/** Asked before anything that would cut a running request short. */
function StopFirst({ who, act, stay, go, children }: { who: string; act: string; stay: () => void; go: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), s = useSyncExternalStore(subscribe, chat)
  useEffect(() => ref.current!.showModal(), [])
  // It finished while the question was open, so there is nothing left to lose.
  useEffect(() => { if (s && !s.busy) go() }, [s?.busy])
  return <dialog ref={ref} className="ask" onClose={stay}><div className="sheet"><h2>{who} is still working</h2><p>{children}</p><footer><button autoFocus onClick={() => ref.current!.close()}>Keep working</button><button className="danger" onClick={go}>{act}</button></footer></div></dialog>
}
function Ask({ q }: { q: Question }) {
  const [on, set] = useState<string[]>([]), say = (text: string) => void run('answer', { id: q.id, text })
  return <div className="question" role="group" aria-label="Question"><strong>{q.text}</strong>
    {q.options.map(o => <button key={o.label} aria-pressed={q.many ? on.includes(o.label) : undefined} onClick={() => q.many ? set(on.includes(o.label) ? on.filter(x => x !== o.label) : [...on, o.label]) : say(o.label)}><span>{o.label}</span>{o.detail && <small>{o.detail}</small>}</button>)}
    <div className="acts">{q.many && <button className="primary" disabled={!on.length} onClick={() => say(on.join(', '))}>Answer</button>}<button onClick={() => say('Decide for me, using your own judgment.')}>Decide for me</button></div>
    <p>Or type your own answer below.</p></div>
}
function Steps({ s }: { s: Talk }) {
  const done = s.tasks.filter(t => t.state === 'done').length
  if (!s.tasks.length || (!s.busy && !s.unfinished)) return null
  return <details className="steps" open><summary>{s.busy ? 'Working on it' : 'Not finished'}<small>{done} of {s.tasks.length}</small></summary>
    <ul>{s.tasks.map((t, i) => <li key={i} className={t.state}>{t.state === 'done' ? <Check /> : t.state === 'doing' && s.busy ? <LoaderCircle className="spin" /> : <Circle />}{t.text}</li>)}</ul></details>
}

function Meter({ name, limit }: { name: string; limit: Limit | null }) {
  // Once a limit's reset time has passed, the old number no longer means anything.
  const over = !!limit?.resetsAt && limit.resetsAt < Date.now(), pct = !limit || over ? 0 : Math.round(limit.percent)
  const when = limit?.resetsAt && !over ? new Date(limit.resetsAt) : null, today = when?.toDateString() === new Date().toDateString()
  return <div className="meter"><p><span>{name}</span><strong>{limit ? `${pct}%` : 'Unknown'}</strong></p>
    <div className={`bar ${pct >= 90 ? 'high' : pct >= 75 ? 'warm' : ''}`} role="meter" aria-label={`${name} used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
    <small>{when ? `Resets ${when.toLocaleString([], { ...(today ? {} : { weekday: 'short' }), hour: 'numeric', minute: '2-digit' })}` : limit ? 'Not started' : ''}</small></div>
}
export function Gauge({ s }: { s: AssistantState }) {
  const u = s.usage, [, tick] = useState(0)
  useEffect(() => {
    const look = () => { tick(n => n + 1); if (!document.hidden) void post('/api/assistant/usage').catch(() => {}) }
    const t = setInterval(look, 120000); document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, [])
  if (!u) return <div className="gauge"><small>Reading your plan's usage</small></div>
  if (!u.fiveHour && !u.weekly) return <div className="gauge"><small>Your plan's usage can't be read right now.</small><button onClick={() => run('usage')}>Try again</button></div>
  return <div className="gauge" title={`${s.detail ? `Your ${s.detail} plan's` : 'Plan'} usage as of ${new Date(u.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}>{u.fiveHour && <Meter name="5-hour limit" limit={u.fiveHour} />}{u.weekly && <Meter name="Weekly limit" limit={u.weekly} />}
    {u.paying && !s.notice && <small className="paying">Your plan is used up. Claude is using your usage credits.</small>}
    {u.failed && <small className="stale">Couldn't update. Showing {new Date(u.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</small>}</div>
}

/** What was typed but not sent, kept while the panel is hidden. */
let draft = ''
export function AssistantPanel() {
  const { tips } = useApp(), s = useSyncExternalStore(subscribe, chat), { project: p, selected, picks, log: history } = useView()!, att = useChips(p.id), [over, setOver] = useState(false), pick = useRef<HTMLInputElement>(null), [text, write] = useState(draft), setText = (t: string) => { draft = t; write(t) }, log = useRef<HTMLDivElement>(null), time = useRef<HTMLSpanElement>(null)
  const asked = useRef(''), stick = useRef(true), [fresh, setFresh] = useState(false)
  useEffect(() => { if (s && asked.current !== s.provider) { asked.current = s.provider; if (s.account === 'checking' && s.provider !== 'other') void run('check') } }, [s])
  useEffect(() => { if (stick.current && log.current) log.current.scrollTop = log.current.scrollHeight }, [s, text, att.chips.length])
  useEffect(() => { const f = () => { if (time.current) time.current.textContent = clock(player.time) }; f(); return player.on(f) })
  if (!s) return <aside className="assistant" aria-label="Assistant" />
  if (s.provider === 'other') return <aside className="assistant" aria-label="Assistant"><header aria-label="Assistant"><ProviderSwitch /></header><div className="log"><OtherApps /></div></aside>
  const ready = s.account === 'plan', layer = p.layers.find(l => l.id === selected)
  const where = { selected: picks.length > 1 ? picks : selected, playhead: player.time }
  const attachable = ready && !s.question, waiting = att.chips.some(c => c.busy)
  const send = async (t = text) => {
    if ((!t.trim() && !att.chips.length) || (s.busy && !s.question) || (waiting && !s.question)) return; stick.current = true; setText(''); if (s.question) return void run('answer', { id: s.question.id, text: t }); const files = att.chips.map(c => ({ id: c.id, use: c.use })); att.clear(); void run('send', { ...where, text: t.trim() ? t : files.length > 1 ? 'Look at these and tell me how you would use them.' : 'Look at this and tell me how you would use it.', files })
  }
  const takes = (e: React.DragEvent) => attachable && (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('application/x-cuelight-file'))
  return <aside className={over ? 'assistant over' : 'assistant'} aria-label="Assistant" onDragOver={e => { if (!takes(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setOver(true) }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }}
    onDrop={e => { if (!takes(e)) return; e.preventDefault(); e.stopPropagation(); setOver(false); const id = e.dataTransfer.getData('application/x-cuelight-file'), a = p.assets.find(a => a.id === id); if (a) att.asset(a.id, a.name); else att.files(e.dataTransfer.files) }}>
    {over && <div className="here">Drop to attach to your message</div>}
    <header aria-label="Assistant"><ProviderSwitch />
      <button className="icon" title="New conversation" aria-label="New conversation" disabled={!s.messages.length} onClick={() => s.busy ? setFresh(true) : run('new')}><RotateCcw /></button></header>
    {fresh && <StopFirst who={called(s.provider)} act="Stop and start over" stay={() => setFresh(false)} go={() => { setFresh(false); void run('new') }}>A new conversation stops this request. What's been done so far stays in your video.</StopFirst>}
    {ready && s.provider !== 'local' && <Gauge s={s} />}
    <div className="log" ref={log} onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}>
      {!ready && !s.busy && <Account s={s} />}
      {ready && s.provider === 'local' && !s.messages.length && <p className="weak"><CircleAlert />The local model only manages simple single edits. Switch to Claude or ChatGPT for anything more.</p>}
      {ready && tips && !s.messages.length && <div className="gate"><h3>What should happen on screen?</h3><p>{s.provider === 'local' ? 'Ask for one small change at a time.' : 'Ask for a scene, a change or an opinion.'} You'll see each edit as it's made, and you can undo it.</p>{(s.provider === 'local' ? SIMPLE : IDEAS).map(i => <button key={i} className="idea" onClick={() => void send(i)}>{i}</button>)}</div>}
      {s.messages.map(m => <div key={m.id} className={m.role === 'you' ? 'msg you' : 'msg reply'}>{m.parts.map((x, i) => <PartView key={i} part={x} />)}</div>)}
      {s.busy && !s.question && !s.messages.at(-1)?.parts.length && <p className="hint" role="status">Starting {called(s.provider)}</p>}
      {s.question && <Ask key={s.question.id} q={s.question} />}
      {!s.busy && !!s.group && history.at(-1)?.group === s.group && <button className="takeback" title="Takes back everything the assistant changed in its last reply" onClick={undo}><Undo2 />Undo this reply's changes</button>}
      {s.notice && <div className="limit" role="alert"><CircleAlert /><div><p>{s.notice.text}</p>{s.notice.kind === 'credits' && s.provider === 'claude' && !s.busy && <><button className="primary" onClick={() => { stick.current = true; void post('/api/settings', { claudeCredits: true }).then(() => run('continue', where)).catch(e => notify(e.message, true)) }}><Play />Continue with credits</button><small>From now on it won't pause. Credits cost money. You can change this in Settings &gt; Assistant.</small></>}</div></div>}
    </div>
    {ready && <Steps s={s} />}
    {ready && s.unfinished && s.notice?.kind !== 'credits' && <div className="resume"><button className="primary" onClick={() => { stick.current = true; void run('continue', where) }}><Play />Continue where it stopped</button></div>}
    {ready && <form onSubmit={e => { e.preventDefault(); void send() }}>
      {!s.question && <Chips {...att} />}
      <textarea aria-label="Message" placeholder={s.question ? 'Type your own answer' : 'Describe an edit'} rows={3} value={text} onChange={e => setText(e.target.value)} onPaste={e => { const f = [...e.clipboardData.files]; if (f.length && attachable) { e.preventDefault(); att.files(f) } }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} />
      <div>{attachable && <><button type="button" className="icon" aria-label="Attach files" title="Attach files. You can also paste or drop them here" onClick={() => pick.current!.click()}><Paperclip /></button><input ref={pick} type="file" multiple hidden accept="image/*,audio/*,video/*,.mkv,.txt,.md,.srt,.vtt,.csv,.json" onChange={e => { att.files(e.target.files ?? []); e.target.value = '' }} />
        <button type="button" className="icon" aria-label="Attach this frame" title="Attach the frame at the playhead" onClick={att.frame}><Camera /></button></>}<span className="sees" title="Sent with your message"><span ref={time} />{picks.length > 1 ? `, ${picks.length} items` : layer && `, ${layer.name || layer.id}`}</span>
                {s.busy && !(s.question && text.trim()) ? <button type="button" aria-label="Stop" title="Stop" onClick={() => run('stop')}><Square /></button> : <button className="primary" aria-label="Send" title="Send" disabled={s.question ? !text.trim() : waiting || (!text.trim() && !att.chips.length)}><ArrowUp /></button>}</div>
      <div className="pick"><ModelPicker s={s} /></div>
    </form>}
  </aside>
}
