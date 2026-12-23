// Stands in for the program that runs a model, so tests need no model and no graphics card.
import { appendFileSync } from 'node:fs'
const [role] = process.argv.slice(2), log = (s: string) => appendFileSync(process.env.FAKE_LOCAL_LOG!, `${s}\n`)
log(`start ${role} ${process.pid}`)
const answers = new Map<number, (v: unknown) => void>(); let calls = 0
process.on('message', async (a: any) => {
  if ('answer' in a) { answers.get(a.answer)?.(a.value); return }
  log(`job ${role} ${JSON.stringify(a).slice(0, 3000)}`)
  const done = (value: unknown) => process.send!({ id: a.id, value }), call = (name: string, input: object) => new Promise(ok => { const n = ++calls; answers.set(n, ok); process.send!({ id: a.id, call: n, name, input }) })
  if (a.do === 'listen') { process.send!({ id: a.id, percent: 50 }); return done({ language: 'en', words: [['Hello', 0, 0.4], ['there.', 0.4, 0.9], ['Cut', 2, 2.3], ['this', 2.3, 2.6], ['part.', 2.6, 3], ['Bye', 4, 4.4], ['now.', 4.4, 4.9]].map(([text, start, end]) => ({ text, start, end })) }) }
  if (a.do === 'write' && /design short sounds/.test(a.system)) return done({ name: 'Zap', parts: [{ wave: 'saw', start: 0, seconds: 0.3, attack: 9, pitch: 900000, endPitch: 100, filter: 'none', cutoff: 0, endCutoff: 0, volume: 7, times: 1, every: 0 }], echo: 3 })
  if (a.do === 'write' && /ingredients of a simple tune/.test(a.system)) return done({ name: 'Calm', tempo: 80, key: 'A', scale: 'minor', instrument: 'pluck', chords: [6, 4, 1, 5], melody: [1, 2, 3, 0, 5, 4, 3, 2, 1, 2, 3, 0, 5, 4, 2, 1], drums: true })
  if (a.do === 'write') return done(a.schema ? { items: ['one', 'two'] } : `did: ${a.text.length}`)
  if (/hang/.test(a.text)) return
  if (/captions/.test(a.text.split('says:')[1])) await call('add_captions', {})
  else { log(`said ${await call('add_text', { text: 'Hi', start: 1, duration: 2, place: 'top', size: 90, color: '#ff0000' })}`); log(`said ${await call('remove_item', { id: 'nope' })}`) }
  process.send!({ id: a.id, text: 'All ' }); process.send!({ id: a.id, text: 'done.' }); done('')
})
process.on('disconnect', () => process.exit(0))
setTimeout(() => process.send!({ ready: true }), 30)
