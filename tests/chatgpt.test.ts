// ChatGPT inside Cuelight: OpenAI's real engine against a stand-in for its servers. Only a plan's included usage may be used.
import { createCanvas, loadImage } from '@napi-rs/canvas'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import WebSocket from 'ws'
import type { AssistantState } from '../server/assistant.ts'
import { ROOT } from '../server/paths.ts'
import { fakeOpenAI, fakeSignIn } from './fake-openai.ts'
import { freePort } from './port.ts'

const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`
let dir = '', openai: Awaited<ReturnType<typeof fakeOpenAI>>, server: ChildProcess, ws: WebSocket, state: AssistantState & { provider: string }
const post = async (p: string, body = {}) => { const r = await fetch(BASE + p, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, data: await r.json() } }
const until = async (ok: () => boolean, what: string) => { for (let i = 0; i < 300; i++) { if (state && ok()) return; await new Promise(r => setTimeout(r, 50)) } assert.fail(`${what}: ${JSON.stringify(state)}`) }
const asked = () => openai.seen.filter(s => /\/responses$|images/.test(s.url) && s.body)
const ask = async () => { void post('/api/assistant/send', { text: 'Add a title', playhead: 1.5 }); await until(() => state.busy, 'starts'); await until(() => !state.busy, 'ends') }

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight gpt ')); openai = await fakeOpenAI(); fakeSignIn(path.join(dir, 'gpt'))
  server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, CUELIGHT_PORT: String(PORT), CUELIGHT_PROJECTS: path.join(dir, 'p'), CUELIGHT_EXPORTS: path.join(dir, 'e'), CUELIGHT_SETTINGS: path.join(dir, 's.json'), CUELIGHT_CHATGPT_HOME: path.join(dir, 'gpt'), CUELIGHT_OPENAI: openai.url, CODEX_CA_CERTIFICATE: openai.cert, OPENAI_API_KEY: 'sk-never', CODEX_API_KEY: 'sk-never' } })
  await new Promise<void>((ok, no) => { server.stdout!.on('data', d => String(d).includes('running') && ok()); server.on('exit', () => no(new Error('server stopped'))) })
  ws = new WebSocket(`ws://127.0.0.1:${PORT}`); ws.on('message', d => { const m = JSON.parse(String(d)); if (m.assistant) state = m.assistant }); await new Promise(ok => ws.on('open', ok))
  await post('/api/settings', { provider: 'chatgpt' }); await post('/api/assistant/check'); await until(() => state.provider === 'chatgpt' && state.models.length > 0 && !!state.usage, 'connects')
})
after(async () => { ws.close(); await new Promise(r => { server.on('exit', r); server.kill() }); await openai.close(); await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }) })

test('ChatGPT edits the project with the chosen model and thinking level, on the plan alone', async () => {
  assert.equal(state.account, 'plan'); assert.equal(state.detail, 'Plus'); assert.deepEqual([state.usage!.fiveHour!.percent, state.usage!.weekly!.percent], [12, 34])
  const m = state.models[1]; assert.ok(m.levels.includes('high')); assert.ok(!m.levels.includes('ultra'))
  await post('/api/assistant/model', { model: m.id }); await post('/api/assistant/model', { model: m.id, effort: 'high' }); await ask()
  assert.equal(state.notice, null)
  const [step, said] = state.messages[1].parts; assert.deepEqual(step.kind === 'step' && [step.step.label, step.step.state], ['Add a title', 'done']); assert.deepEqual(said, { kind: 'text', text: 'The title is on screen.' })
  assert.equal((await (await fetch(`${BASE}/api/state`)).json()).project.layers[0].id, 'from-gpt')
  const sent = asked()[0].body, all = JSON.stringify(sent); assert.equal(sent.model, m.id); assert.equal(sent.reasoning.effort, 'high'); assert.match(all, /images=\\?\\?"available/)
  if (process.env.DUMP) (await import('node:fs')).writeFileSync(process.env.DUMP, all)
  // apply_patch is always offered by the engine, and the next-but-two test shows that it can't do anything.
  const tools = [...all.matchAll(/### `([^`]+)`/g)].map(m => m[1]).filter(t => !/^(apply_patch|list_mcp_resource(s|_templates)|read_mcp_resource|clock__curr_time|mcp__cuelight__\w+)$/.test(t))
  assert.deepEqual(tools, []); assert.ok(!/declare const tools: \{ (exec_command|spawn_agent|web_search|image_gen)/.test(all)); assert.ok(!all.includes('import_file'))
  assert.ok(!JSON.stringify(openai.seen).includes('sk-never')); assert.ok(!openai.seen.some(s => /analytics/.test(s.url)))
})
test('an image goes into Files', async () => {
  const { status, data } = await post('/api/image', { prompt: 'a red apple', name: 'Apple', shape: 'wide' })
  assert.equal(status, 200, data.error); assert.deepEqual([data.kind, data.name, data.width], ['image', 'Apple.png', 320])
  assert.ok((await (await fetch(`${BASE}/api/state`)).json()).project.assets.some((a: { id: string }) => a.id === data.id))
})
test('the Sound window can have ChatGPT write a sound, and it is given no tools', async () => {
  const n = asked().length, talk = JSON.stringify(state.messages), r = await post('/api/sound/compose', { maker: 'chatgpt', kind: 'effect', text: 'A soft bell', at: [{ start: 1 }] }); assert.equal(r.status, 200, r.data.error); assert.deepEqual([r.data.sounds[0].name, r.data.creditsUsed], ['Soft bell', 0])
  const sent = asked().slice(n); assert.equal(sent.length, 1); const all = JSON.stringify(sent[0].body); assert.match(all, /A soft bell/); assert.ok(!all.includes('mcp__cuelight__')); assert.ok(!/image_gen__/.test(all)); assert.equal(JSON.stringify(state.messages), talk)
  openai.set.used = 100; const no = await post('/api/sound/compose', { maker: 'chatgpt', kind: 'effect', text: 'x', at: [] }); assert.equal(no.status, 400); assert.match(no.data.error, /limit/); assert.equal(asked().length, n + 1); openai.set.used = 12
})
test('an attached picture and text reach the model with the message', async () => {
  const c = createCanvas(1600, 800); c.getContext('2d').fillRect(0, 0, 1600, 800); const at = asked().length
  const add = async (name: string, body: BodyInit) => (await (await fetch(`${BASE}/api/attach?name=${name}`, { method: 'POST', body })).json()).id
  const files = [{ id: await add('look.png', await c.encode('png') as unknown as BodyInit) }, { id: await add('script.md', 'Say hello') }]
  void post('/api/assistant/send', { text: 'Match this', files }); await until(() => state.busy, 'starts'); await until(() => !state.busy, 'ends'); assert.equal(state.notice, null)
  const said = asked()[at].body.input.filter((i: { role?: string }) => i.role === 'user').at(-1).content as { type: string; text?: string; image_url?: string }[]
  const picture = said.find(p => p.type === 'input_image')!; assert.match(picture.image_url!, /^data:image\/\w+;base64,/)
  assert.equal((await loadImage(Buffer.from(picture.image_url!.split(',')[1], 'base64'))).width, 1280)
  const words = said.map(p => p.text ?? '').join(''); assert.match(words, /ONLY LOOK AT IT/); assert.match(words, /Say hello/); assert.match(words, /Match this/)
  assert.deepEqual(state.messages.at(-2)!.parts.map(p => p.kind), ['file', 'file', 'text'])
})
test('images the assistant asks for can be turned off, and are only for when code will not do', async () => {
  const n = asked().length; await post('/api/settings', { aiImages: false })
  const r = await post('/api/image', { prompt: 'a cat', source: 'claude' }); assert.equal(r.status, 400); assert.match(r.data.error, /turned off/); assert.equal(asked().length, n)
  await post('/api/settings', { aiImages: true })
})
test('nothing is sent at the limit, near it with paid credits on, or when usage cannot be read', async () => {
  const n = asked().length
  openai.set.used = 100; await ask(); assert.equal(state.notice?.kind, 'limit'); assert.equal((await post('/api/image', { prompt: 'x' })).status, 400)
  openai.set.used = 96; openai.set.credits = true; await ask(); assert.equal(state.notice?.kind, 'credits')
  openai.set.usage = false; await ask(); assert.equal(state.notice?.kind, 'error')
  assert.equal(asked().length, n); Object.assign(openai.set, { used: 12, credits: false, usage: true })
})
test('it cannot write files, even if it tries', async () => {
  const targets = [path.join(dir, 'made.txt'), path.join(os.tmpdir(), `cuelight-chatgpt-${PORT}`, 'made.txt'), 'made.txt']
  for (const f of targets) {
    openai.set.code = `let r; try { r = await tools.apply_patch(${JSON.stringify(`*** Begin Patch\n*** Add File: ${f}\n+hello\n*** End Patch\n`)}) } catch (e) { r = String(e) } text(r ?? 'none')`
    await ask()
    if (process.env.DUMP) console.log(f, JSON.stringify(asked().at(-1)!.body.input.at(-1)).slice(0, 700))
  }
  openai.set.code = ''
  for (const f of targets.slice(0, 2)) assert.ok(!existsSync(f), f)
})
test('stop works mid-request, and signing out disconnects', async () => {
  openai.set.slow = true; void post('/api/assistant/send', { text: 'x' }); const n = asked().length
  for (let i = 0; asked().length === n && i < 100; i++) await new Promise(r => setTimeout(r, 50))
  assert.ok(state.busy); await post('/api/assistant/stop'); openai.set.slow = false
  // The next request goes out at once, while word of the stopped one is still on its way.
  const had = state.messages.length; void post('/api/assistant/send', { text: 'Add a title', playhead: 1.5 })
  await until(() => state.messages.length > had && !state.busy, 'the next one ends'); assert.deepEqual(state.notice, null); assert.ok(state.messages.at(-1)!.parts.length, 'the new reply is not cut short')
  await post('/api/chatgpt/sign-out'); await until(() => state.account === 'out', 'signs out'); await post('/api/assistant/send', { text: 'x' }); await until(() => !state.busy && !!state.notice, 'refuses'); assert.equal((state.notice as AssistantState['notice'])?.kind, 'error')
})
