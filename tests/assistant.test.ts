// The panel must only ever use the person's Claude plan. These checks use a stand-in for Claude Code.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import WebSocket from 'ws'
import type { AssistantState } from '../server/assistant.ts'
import { ROOT } from '../server/paths.ts'

const PORT = 4900 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`
let dir = '', server: ChildProcess, ws: WebSocket, state: AssistantState
const post = (p: string, body = {}) => fetch(BASE + p, { method: 'POST', body: JSON.stringify(body) })
const mode = (m: string) => writeFile(path.join(dir, 'mode'), m)
const until = async (ok: () => boolean, what: string) => { for (let i = 0; i < 200; i++) { if (state && ok()) return; await new Promise(r => setTimeout(r, 50)) } assert.fail(`${what}: ${JSON.stringify(state)}`) }
const ask = async (text = 'Add a title') => { void post('/api/assistant/send', { text, selected: null, playhead: 1.5 }); await until(() => state.busy, 'starts'); await until(() => !state.busy, 'ends') }

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight assistant ')); await mode('plan')
  server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, CUELIGHT_PORT: String(PORT), CUELIGHT_PROJECTS: path.join(dir, 'p'), CUELIGHT_EXPORTS: path.join(dir, 'e'),
    CUELIGHT_CLAUDE: path.join(ROOT, 'tests/fake-claude.ts'), CLAUDE_CONFIG_DIR: dir, ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_AUTH_TOKEN: 'x', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_BASE_URL: 'http://x', CLAUDE_CODE_OAUTH_TOKEN: 'x', ANTHROPIC_PROFILE: 'x' } })
  await new Promise<void>(ok => server.stdout!.on('data', d => String(d).includes('running') && ok()))
  ws = new WebSocket(`ws://127.0.0.1:${PORT}`); ws.on('message', d => { const m = JSON.parse(String(d)); if (m.assistant) state = m.assistant })
  await new Promise(ok => ws.on('open', ok))
})
after(async () => { ws.close(); await new Promise(r => { server.on('exit', r); server.kill() }); await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

test('a request edits the project, with no way to reach paid API credits', async () => {
  await ask()
  assert.equal(state.notice, null); assert.equal(state.detail, 'Max')
  assert.deepEqual(state.messages[1].parts, [{ kind: 'text', text: 'Adding a title.' }, { kind: 'step', step: { id: 't1', label: 'Add a title', state: 'done' } }, { kind: 'text', text: 'Done. The title is **on screen**.' }])
  const s = await (await fetch(`${BASE}/api/state`)).json()
  assert.equal(s.project.layers[0].id, 'from-claude'); assert.equal(s.log.at(-1).source, 'claude')
  const { env, args, input } = JSON.parse(await readFile(path.join(dir, 'seen.json'), 'utf8'))
  assert.deepEqual(env.filter((k: string) => /ANTHROPIC|TOKEN|KEY|BEDROCK|VERTEX|FOUNDRY/i.test(k)), [])
  assert.ok(!args.includes('--bare')); assert.equal(args[args.indexOf('--tools') + 1], ''); assert.equal(args[args.indexOf('--setting-sources') + 1], '')
  assert.match(input, /playhead="1.50s"/); assert.match(input, /sound="not connected"/); assert.ok(!args.includes('--resume'))
  await ask('Again')
  const again = JSON.parse(await readFile(path.join(dir, 'seen.json'), 'utf8')).args
  assert.equal(again[again.indexOf('--resume') + 1], 'session-1')
})
test('the gauge shows the 5-hour and weekly limits, and keeps the last reading if one fails', async () => {
  await until(() => state.usage?.weekly?.percent === 52 && state.usage.fiveHour?.percent === 19, 'usage')
  assert.deepEqual([state.usage!.fiveHour, state.usage!.weekly, state.usage!.failed], [{ percent: 19, resetsAt: Date.parse('2027-01-02T11:50:00Z') }, { percent: 52, resetsAt: Date.parse('2027-01-05T20:00:00Z') }, false])
  await mode('nousage'); await new Promise(r => setTimeout(r, 5100)); await post('/api/assistant/usage'); await until(() => state.usage!.failed, 'fails')
  assert.equal(state.usage!.weekly!.percent, 52); await mode('plan')
})
test('models come from the account, and each keeps its own thinking level', async () => {
  assert.deepEqual(state.models.map(m => [m.id, m.label, m.levels.length, !!m.older]), [['default', 'Default (Opus 5.6)', 5, false], ['haiku', 'Haiku', 0, false], ['claude-opus-4-8', 'Opus 4.8', 2, true]])
  const sent = async () => { await ask(); return JSON.parse(await readFile(path.join(dir, 'seen.json'), 'utf8')).args as string[] }
  await post('/api/assistant/model', { model: 'claude-opus-4-8', effort: 'high' }); let a = await sent()
  assert.equal(a[a.indexOf('--model') + 1], 'claude-opus-4-8'); assert.equal(a[a.indexOf('--effort') + 1], 'high')
  await post('/api/assistant/model', { model: 'haiku' }); a = await sent(); assert.ok(!a.includes('--effort'))
  await post('/api/assistant/model', { model: 'claude-opus-4-8' }); await until(() => state.effort === 'high', 'remembers')
  await post('/api/assistant/model', { model: 'default' }); assert.ok(!(await sent()).includes('--effort'))
})
type More = AssistantState & { tasks: { state: string }[]; question: { id: string; text: string; options: { label: string }[] } | null; unfinished: boolean; provider: string }
const more = () => state as More
const said = () => state.messages.flatMap(m => m.parts.map(p => p.kind === 'text' ? p.text : p.step.label))
test('a reply that stops early or loses its connection is carried on until every step is done', async () => {
  await post('/api/assistant/new'); await mode('steps')
  void post('/api/assistant/send', { text: 'Make a video about bees', playhead: 0 }); await until(() => state.busy, 'starts'); await until(() => !state.busy, 'ends')
  assert.deepEqual(more().tasks.map(t => t.state), ['done', 'done', 'done']); assert.equal(more().unfinished, false); assert.equal(state.notice, null)
  assert.deepEqual(said(), ['Make a video about bees', 'Part 1.', 'Carried on with the steps that were left', 'Part 2.', 'Reconnected and carried on', 'Part 3.'])
  const second = await readFile(path.join(dir, 'seen-2.txt'), 'utf8'); assert.match(second, /Steps left: Place it; Check it/); assert.match(second, /about bees/)
})
test('it gives up politely when nothing moves, and can be continued', async () => {
  await post('/api/assistant/new'); await mode('stuck')
  void post('/api/assistant/send', { text: 'Loop', playhead: 0 }); await until(() => state.busy, 'starts'); await until(() => !state.busy, 'ends')
  assert.equal(more().unfinished, true); assert.equal(state.messages.filter(m => m.role === 'assistant').length, 3)
  await writeFile(path.join(dir, 'count'), '2'); await mode('steps'); void post('/api/assistant/continue', { playhead: 0 }); await until(() => state.busy, 'starts'); await until(() => !state.busy, 'ends')
  assert.equal(more().unfinished, false); assert.equal(state.messages.filter(m => m.role === 'you').length, 1)
  assert.equal((await post('/api/assistant/new')).status, 200); assert.equal((await post('/api/assistant/continue')).status, 400)
})
test('a question waits for its answer, and an open request can\'t be dropped by accident', async () => {
  await mode('ask'); void post('/api/assistant/send', { text: 'Make a video', playhead: 0 }); await until(() => !!more().question, 'asks')
  assert.equal(more().question!.text, 'Which style?'); assert.equal(state.busy, true)
  const r = await post('/api/settings', { provider: 'chatgpt' }); assert.equal(r.status, 400); assert.match((await r.json()).error, /still working/)
  assert.equal((await post('/api/projects/create', { name: 'x' })).status, 400); assert.equal((await (await fetch(`${BASE}/api/state`)).json()).working, true)
  await post('/api/assistant/answer', { id: more().question!.id, text: 'Dark' }); await until(() => !state.busy, 'ends')
  assert.equal(more().question, null); assert.equal(said().at(-1), 'The user answered: Dark')
  void post('/api/assistant/send', { text: 'Again', playhead: 0 }); await until(() => !!more().question, 'asks again')
  assert.equal((await post('/api/settings', { provider: 'other', stop: true })).status, 200); await until(() => more().provider === 'other' && !state.busy && !more().question, 'stops and switches')
  await post('/api/settings', { provider: 'claude' }); await post('/api/assistant/new'); await mode('plan')
})
test('nothing is sent without a plan sign-in', async () => {
  await rm(path.join(dir, 'seen.json'))
  await mode('key'); await ask(); assert.equal(state.account, 'other')
  await mode('out'); await ask(); assert.equal(state.account, 'out')
  await assert.rejects(readFile(path.join(dir, 'seen.json')))
})
test('it stops for API keys, plan limits and paid credits', async () => {
  for (const [m, kind] of [['sneaky', 'credits'], ['limit', 'limit'], ['credits', 'credits']]) { await mode(m); await ask(); assert.equal(state.notice?.kind, kind, m) }
})
test('stop ends a request at once, and a new project starts a new conversation', async () => {
  await mode('slow'); void post('/api/assistant/send', { text: 'x' }); await until(() => state.busy, 'starts')
  await new Promise(r => setTimeout(r, 600)); await post('/api/assistant/stop'); await until(() => !state.busy, 'stops')
  await post('/api/projects/create', { name: 'Other' }); await until(() => !state.messages.length, 'clears')
})
