/** The video as text. Deleting or moving words cuts or moves that part of the whole video. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Ear, LoaderCircle, MoveHorizontal, Scissors, X } from 'lucide-react'
import { spokenKey } from '../../shared/duck.ts'
import { modelFor } from '../../shared/local.ts'
import { isFiller, type Pause } from '../../shared/pauses.ts'
import type { Word } from '../../shared/words.ts'
import { edit, keyName, notify, post, sounds, useApp, useView } from './client.ts'
import { GetModel, bestModel, useLocal } from './local.tsx'
import { player } from './player.ts'
import { clock } from './timeline.tsx'

type Said = { words: Word[]; pauses: Pause[]; heard: boolean }
const r = (n: number) => Math.round(n * 1000) / 1000
export function Transcript() {
  const { project: p } = useView()!, app = useApp(), s = useLocal(), ready = !!s && !!modelFor(s, 'listen', app.localListener), best = bestModel(s, 'listen')
  const [said, setSaid] = useState<Said | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [pick, setPick] = useState<[number, number] | null>(null), [moving, setMoving] = useState(false), [least, setLeast] = useState(0.6), [fillers, setFillers] = useState(true), [spare, setSpare] = useState<Set<string>>(new Set()), [on, setOn] = useState(false)
  const list = useRef<HTMLDivElement>(null), from = useRef<number | null>(null), turn = useRef(0), words = useRef(''), key = `${p.id} ${p.settings.duration} ${spokenKey(p, sounds()?.library ?? [])}`
  const listen = async () => {
    const mine = ++turn.current; setBusy(true); setError('')
    try { const got = await post<Said>('/api/words', { least, keep: Math.min(0.08, least / 3), fillers }); if (mine !== turn.current) return
      // The same words again, for example after a sound was moved: what you selected stays selected.
      const same = got.words.map(w => w.text).join(' ') === words.current; words.current = got.words.map(w => w.text).join(' ')
      setSaid(got); if (!same) { from.current = null; setPick(null); setMoving(false) } }
    catch (e) { if (mine === turn.current) { setSaid(null); setError((e as Error).message) } } finally { if (mine === turn.current) setBusy(false) }
  }
  useEffect(() => { turn.current++; setSaid(null); setOn(false); setBusy(false); setError(''); setSpare(new Set()) }, [p.id])
  // Once it has been listened to, it keeps up with the video by itself. Files that were heard before are not heard again.
  useEffect(() => { if (!on) return; const t = setTimeout(() => void listen(), 350); return () => clearTimeout(t) }, [on, key, least, fillers, ready])
  useEffect(() => {
    if (!said) return
    const el = list.current!, words = el.querySelectorAll<HTMLElement>('[data-i]'); let was = -1
    const f = () => { let i = -1; for (let a = 0, b = said.words.length - 1; a <= b;) { const m = (a + b) >> 1; if (said.words[m].start <= player.time) { i = m; a = m + 1 } else b = m - 1 } if (i === was) return; words[was]?.classList.remove('now'); words[i]?.classList.add('now'); was = i; if (player.playing && i >= 0) words[i]?.scrollIntoView({ block: 'nearest' }) }
    f(); return player.on(f)
  }, [said])
  // Words and the pauses between them, in order.
  const items = useMemo(() => said ? [...said.words.map((w, i) => ({ at: w.start, w, i, q: undefined as Pause | undefined })), ...said.pauses.filter(q => q.kind === 'pause').map(q => ({ at: q.from, w: undefined, i: -1, q }))].sort((a, b) => a.at - b.at) : [], [said])
  const name = (q: Pause) => `${q.kind}${q.from.toFixed(2)}`, cuts = said?.pauses.filter(q => !spare.has(name(q))) ?? [], total = cuts.reduce((n, q) => n + q.to - q.from, 0), going = new Set(cuts.filter(q => q.kind === 'filler').map(q => q.from.toFixed(2)))
  const span = pick && ([Math.min(...pick), Math.max(...pick)] as const), picked = (i: number) => !!span && i >= span[0] && i <= span[1]
  /** The words, with half of any short gap on either side, so nothing of them is left. */
  const range = () => { const w = said!.words, [a, b] = span!, before = w[a - 1]?.end ?? 0, after = w[b + 1]?.start ?? p.settings.duration; return [r(w[a].start - Math.min(0.06, Math.max(0, w[a].start - before) / 2)), r(w[b].end + Math.min(0.06, Math.max(0, after - w[b].end) / 2))] as const }
  const run = async (job: () => Promise<unknown>, done: string) => { try { await job(); notify(`${done} ${keyName('Z')} brings it back.`) } catch (e) { notify((e as Error).message, true) } }
  const remove = () => { if (!span || busy) return; const [a, b] = range(), n = span[1] - span[0] + 1; setPick(null); void run(() => post('/api/cut', { remove: [[a, b]], label: n === 1 ? 'Cut a word' : `Cut ${n} words`, source: 'you' }), `Cut ${n === 1 ? 'that word' : `those ${n} words`} out of the video.`) }
  const move = (i: number) => {
    const w = said!.words, [a, b] = range(); setMoving(false)
    if (picked(i) || picked(i - 1) && i === span![1] + 1) return
    const at = i >= w.length ? p.settings.duration : r(w[i].start - Math.min(0.06, Math.max(0, w[i].start - (w[i - 1]?.end ?? 0)) / 2))
    setPick(null); void edit([{ op: 'move_time', from: a, to: b, at }], 'Move words')
  }
  const press = (i: number, shift: boolean) => { if (moving) return move(i); if (shift && pick) return setPick([pick[0], i]); from.current = i; setPick([i, i]); player.seek(said!.words[i].start + 0.005) }
  return <div className="inspector transcript" aria-label="Transcript" tabIndex={-1} onKeyDown={e => { if ((e.target as HTMLElement).closest('input')) return; if ((e.key === 'Delete' || e.key === 'Backspace') && span) { e.preventDefault(); e.stopPropagation(); remove() } if (e.key === 'Escape' && pick) { e.stopPropagation(); if (moving) setMoving(false); else setPick(null) } }}>
    {!on ? <div className="start"><p>See what is said as text. Delete words to cut that part of the video, or move them to another place.</p>
      {!ready && best && <><p className="hint">Reading words needs a free model that runs on this computer. Without it, only pauses are found.</p><GetModel m={best} primary /></>}
      <button className={ready ? 'primary' : ''} onClick={() => setOn(true)}><Ear />{ready ? 'Listen to the video' : 'Only find pauses'}</button></div>
      : <>
        <div className="tidy"><label className="check"><input type="checkbox" checked={fillers} disabled={!!said && !said.heard} onChange={e => setFillers(e.target.checked)} />Words like um and uh</label>
          <label className="field"><span>Pauses longer than {least.toFixed(1)} s</span><input type="range" min={0.2} max={3} step={0.1} value={least} onChange={e => setLeast(+e.target.value)} /></label>
          <button disabled={!cuts.length || busy} onClick={() => void run(() => post('/api/cut', { remove: cuts.map(q => [q.from, q.to]), label: 'Cut pauses', source: 'you' }), `Cut ${cuts.length} ${cuts.length === 1 ? 'part' : 'parts'}.`)}><Scissors />{cuts.length ? `Cut ${cuts.length} marked, ${total.toFixed(1)} s` : 'No pauses to cut'}</button></div>
        {!!said?.words.length && <div className="acts" role="toolbar" aria-label="Selected words">{moving ? <><span>Click the word it should go before.</span><button onClick={() => setMoving(false)}><X />Cancel</button></> : <><button disabled={!span || busy} title="Cut the selected words out of the video (Delete)" onClick={remove}><Scissors />Cut out</button><button disabled={!span || busy} title="Move the selected words, and their part of the video, somewhere else" onClick={() => setMoving(true)}><MoveHorizontal />Move</button></>}</div>}
        {busy && !said && <p className="hint working" role="status"><LoaderCircle className="spin" />Listening</p>}
        {error && <p className="bad" role="alert">{error}</p>}
        {said && !said.heard && <p className="hint">These are the quiet parts. {ready ? '' : <>To see words, download the model for listening. {best && <GetModel m={best} />}</>}</p>}
        <div ref={list} aria-busy={busy} className={moving ? 'said moving' : 'said'} onPointerUp={() => { from.current = null }} onPointerLeave={() => { from.current = null }}>
          {items.map(x => x.w ? <button key={`w${x.i}`} data-i={x.i} aria-pressed={picked(x.i)} className={isFiller(x.w.text) && going.has(x.w.start.toFixed(2)) ? 'um' : ''} title={clock(x.w.start)}
            onPointerDown={e => { if (e.button) return; e.currentTarget.releasePointerCapture?.(e.pointerId); press(x.i, e.shiftKey) }} onPointerEnter={() => { if (from.current !== null && !moving) setPick([from.current, x.i]) }} onKeyDown={e => { if (e.key === 'Enter') press(x.i, e.shiftKey) }}>{x.w.text.trim()}</button>
            : <button key={name(x.q!)} className="gap" aria-pressed={!spare.has(name(x.q!))} title={spare.has(name(x.q!)) ? 'This pause stays. Click to mark it for cutting' : 'Marked for cutting. Click to keep it'} onClick={() => setSpare(s => { const n = new Set(s), k = name(x.q!); if (!n.delete(k)) n.add(k); return n })}>{said!.heard ? '' : `${clock(x.q!.from)}, `}{(x.q!.to - x.q!.from).toFixed(1)} s</button>)}
          {moving && !!said?.words.length && <button className="gap" onClick={() => move(said.words.length)}>To the end</button>}</div>
        {said?.heard && !said.words.length && <p className="hint">No words were heard.</p>}
      </>}
  </div>
}
