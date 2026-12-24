// Models on this computer: getting them, one in memory at a time, captions, handing off jobs, and the warned assistant. Uses stand-ins.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import WebSocket from 'ws'
import { ROOT } from '../server/paths.ts'
import { run } from '../server/ffmpeg.ts'
import { applyEdits, newProject, upgrade } from '../shared/edits.ts'
import { FORMAT } from '../shared/schema.ts'
import { spoken, spokenKey } from '../shared/duck.ts'
import { LOCAL_MODELS, type LocalState } from '../shared/local.ts'
import { effectFrom, tuneFrom } from '../server/composer.ts'
import { effort, lengthOf, recipeSchema } from '../shared/synth.ts'
import { groups, quietParts, reword, wordsFrom } from '../shared/words.ts'
import { freePort } from './port.ts'

const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`
let dir = '', server: ChildProcess, claude: Client, ws: WebSocket, local: LocalState, talk: any, files: http.Server, ranges: string[] = [], slow = false
const post = async (p: string, body = {}) => { const r = await fetch(BASE + p, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, data: await r.json() } }
const project = async () => (await (await fetch(`${BASE}/api/state`)).json()).project
const use = async (name: string, args = {}) => { const r = await claude.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }; return { error: !!r.isError, text: r.content[0].text, data: r.isError ? null : JSON.parse(r.content[0].text) } }
const log = () => readFile(path.join(dir, 'log'), 'utf8').catch(() => ''), until = async (f: () => unknown, ms = 5000) => { for (const end = Date.now() + ms; !await f();) { if (Date.now() > end) throw new Error(`Never happened: ${f}`); await new Promise(r => setTimeout(r, 20)) } }
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const pids = async (role: string) => [...(await log()).matchAll(new RegExp(`start ${role} (\\d+)`, 'g'))].map(m => +m[1])
const whisper = LOCAL_MODELS[0], small = LOCAL_MODELS[1], qwen = LOCAL_MODELS[2]
/** Sends a message and waits for its own reply, not the one before. */
const chat = async (text: string) => { const n = talk.messages.length; assert.equal((await post('/api/assistant/send', { text, playhead: 1 })).status, 200); await until(() => talk.messages.length > n && !talk.busy); return JSON.stringify(talk.messages.at(-1)) }
const have = (id: string) => local.models.find(m => m.id === id)!

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight local '))
  // A few bytes standing in for each model.
  files = http.createServer((q, r) => {
    const all = Buffer.alloc(200000, 7), from = Number(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0); if (q.headers.range) ranges.push(q.headers.range)
    r.writeHead(from ? 206 : 200); r.write(all.subarray(from, from + 1000)); if (slow) return; r.end(all.subarray(from + 1000))
  }).listen(0, '127.0.0.1'); await new Promise(ok => files.once('listening', ok))
  server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CUELIGHT_PORT: String(PORT), CUELIGHT_PROJECTS: path.join(dir, 'p'), CUELIGHT_EXPORTS: path.join(dir, 'e'), CUELIGHT_SETTINGS: path.join(dir, 'settings.json'), CUELIGHT_MODELS: path.join(dir, 'models'), CUELIGHT_MODELS_FROM: `http://127.0.0.1:${(files.address() as { port: number }).port}`, CUELIGHT_LOCAL_WORKER: path.join(ROOT, 'tests/fake-local.ts'), CUELIGHT_LOCAL_IDLE: '700', CUELIGHT_LOCAL_SILENT: '1500', FAKE_LOCAL_LOG: path.join(dir, 'log') } })
  let out = ''; for (const s of [server.stdout!, server.stderr!]) s.on('data', d => { out += d }); await until(() => out.includes('running'))
  ws = new WebSocket(`ws://127.0.0.1:${PORT}`); ws.on('message', d => { const m = JSON.parse(String(d)); if (m.local) local = m.local; if (m.assistant) talk = m.assistant }); await until(() => local)
  claude = new Client({ name: 'test', version: '1' })
  await claude.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'server/mcp.ts')], env: { ...process.env as Record<string, string>, CUELIGHT_PORT: String(PORT) } }))
  const wav = path.join(dir, 'talk.wav'); await run(['-v', 'error', '-f', 'lavfi', '-i', 'sine=300:duration=6', wav])
  const a = await (await fetch(`${BASE}/api/assets?name=talk.wav`, { method: 'POST', body: await readFile(wav) })).json()
  await post('/api/edit', { edits: [{ op: 'set_project', patch: { duration: 12 } }, { op: 'add_audio', clip: { id: 'voice', assetId: a.id, start: 1, voice: true } }] })
})
after(async () => { ws.close(); await claude.close(); await new Promise(r => { server.on('exit', r); server.kill() }); files.closeAllConnections(); files.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

test('words are put together from pieces, and pauses decide where they start and end', () => {
  const p = [[' Hel', 0.3], ['lo', 0.42], [',', 0.5], [' big', 0.7], [' world', 2.2], ['.', 2.3]].map(([text, at], i) => ({ text: String(text), at: Number(at), first: !i }))
  const w = wordsFrom(p, [[0, 0.1], [0.8, 1.9]], 3); assert.deepEqual(w.map(x => x.text), ['Hello,', 'big', 'world.'])
  assert.equal(w[0].start, 0.1); assert.equal(w[1].end, 0.8); assert.equal(w[2].start, 1.9)
  assert.deepEqual(wordsFrom(['你', '好', '吗'].map((text, i) => ({ text, at: i, first: !i })), [], 3).map(x => x.text), ['你', '好', '吗'])
  assert.deepEqual(quietParts([...Array(20).fill(0.5), ...Array(30).fill(0), ...Array(20).fill(0.5)], 0.01).map(x => x.map(n => +n.toFixed(2))), [[0.2, 0.5]])
  const s = 'One two. Three four five'.split(' ').map((text, i) => ({ text, start: i, end: i + 0.9 })); assert.deepEqual(groups(s, 10).map(g => g.map(x => x.text).join(' ')), ['One two.', 'Three four', 'five'])
  assert.deepEqual(reword(s.slice(0, 2), 'Won too.').map(x => [x.text, x.start]), [['Won', 0], ['too.', 1]]); const more = reword(s.slice(0, 2), 'a b c'); assert.equal(more.length, 3); assert.equal(more[0].start, 0); assert.equal(more[2].end, 1.9)
})
test('captions are corrected by time, follow cuts, and older projects still open', () => {
  const words = ['Hello', 'there.', 'Cut', 'this.', 'Bye', 'now.'].map((text, i) => ({ text, start: i, end: i + 0.8 })), p = applyEdits({ ...newProject('x'), settings: { ...newProject('x').settings, duration: 10 } }, [{ op: 'add_layer', layer: { type: 'captions', id: 'c', duration: 10, words } }])
  const said = (q: typeof p) => q.layers[0].type === 'captions' ? q.layers[0].words.map(w => `${w.text}@${w.start}`).join(' ') : ''
  assert.equal(said(applyEdits(p, [{ op: 'caption_text', id: 'c', at: 2.5, text: 'Keep that.' }])), 'Hello@0 there.@1 Keep@2 that.@3 Bye@4 now.@5')
  assert.equal(said(applyEdits(p, [{ op: 'caption_text', id: 'c', at: 2.5, text: '' }])), 'Hello@0 there.@1 Bye@4 now.@5'); assert.throws(() => applyEdits(p, [{ op: 'caption_text', id: 'c', at: 9, text: 'x' }]), /no caption/)
  const cut = applyEdits(p, [{ op: 'shift_time', from: 4, by: -2 }]); assert.equal(said(cut), 'Hello@0 there.@1 Bye@2 now.@3'); assert.equal(cut.layers[0].duration, 8)
  assert.equal(said(applyEdits(p, [{ op: 'shift_time', from: 4, by: 1 }])), 'Hello@0 there.@1 Cut@2 this.@3 Bye@5 now.@6')
  assert.equal((upgrade({ ...newProject('y'), version: 4 }) as { version: number }).version, FORMAT)
})
test('nothing runs before a model is there, and the answer says where to get one', async () => {
  for (const [tool, args] of [['add_captions', {}], ['get_transcript', {}], ['local_help', { instructions: 'x', text: 'y' }]] as const) { const r = await use(tool, args); assert.ok(r.error); assert.match(r.text, /Settings > Local AI/) }
  assert.equal(await log(), '')
})
test('a paused download carries on from where it stopped', async () => {
  slow = true; const first = post('/api/local/get', { id: small.id }); await until(async () => (await stat(path.join(dir, 'models', small.file + '.part')).catch(() => null))?.size === 1000)
  await post('/api/local/pause', { id: small.id }); assert.equal((await first).status, 200); assert.equal(have(small.id).ready, false); await until(() => have(small.id).part === 1000)
  slow = false; assert.equal((await post('/api/local/get', { id: small.id })).status, 200); assert.deepEqual(ranges, ['bytes=1000-']); assert.equal((await stat(path.join(dir, 'models', small.file))).size, 200000)
  await until(() => have(small.id).ready); assert.equal((await post('/api/local/remove', { id: small.id })).status, 200); await until(() => !have(small.id).ready)
  for (const m of [whisper, qwen]) assert.equal((await post('/api/local/get', { id: m.id })).status, 200)
  assert.equal((await post('/api/local/get', { id: '../x' })).status, 400)
})
test('captions land at the right time in the video, and a file is only listened to once', async () => {
  const r = await use('add_captions', { look: { look: 'pop', words: [] } }); assert.ok(!r.error, r.text); assert.equal(r.data.words, 7)
  const l = (await project()).layers.find((l: any) => l.type === 'captions'); assert.deepEqual([l.look, l.duration, l.words[0].start, l.words[2].start], ['pop', 12, 1, 3])
  const t = await use('get_transcript'); assert.deepEqual(t.data.lines.map((x: { at: number; text: string }) => [x.at, x.text]), [[1, 'Hello there.'], [3, 'Cut this part.'], [5, 'Bye now.']])
  assert.equal((await log()).match(/job listen/g)!.length, 1)
  // Refreshing keeps how they look and stays one layer.
  await use('edit_project', { label: 'x', edits: [{ op: 'update_layer', id: l.id, patch: { color: '#00ff00' } }] }); await use('add_captions'); const all = (await project()).layers.filter((l: any) => l.type === 'captions'); assert.equal(all.length, 1); assert.equal(all[0].color, '#00ff00')
  const whole = await use('get_project'); assert.doesNotMatch(whole.text, /"end":/); assert.match(whole.text, /3 captions/); assert.match((await use('get_project', { layerIds: [l.id] })).text, /"at":3,"text":"Cut this part\."/)
  assert.match((await use('add_captions', { language: '../x' })).text, /language|pattern/i)
})
test('captions notice new audio, marked as speech or not, and keep two voices apart', async () => {
  const p = await project(), a = p.assets[0].id, key = (q: any) => q.layers.find((l: any) => l.type === 'captions').heard; assert.equal(key(p), spokenKey(p, []))
  await post('/api/edit', { edits: [{ op: 'add_audio', clip: { id: 'plain', assetId: a, start: 7, duration: 5 } }, { op: 'add_audio', clip: { id: 'over', assetId: a, start: 1.2 } }, { op: 'add_audio', clip: { id: 'song', assetId: a, start: 0, duck: 14 } }] })
  const q = await project(); assert.notEqual(key(q), spokenKey(q, [])); await use('add_captions'); const now = await project(), l = now.layers.find((l: any) => l.type === 'captions'); assert.equal(l.heard, spokenKey(now, []))
  assert.deepEqual((await use('get_transcript')).data.lines.slice(0, 2).map((x: { text: string }) => x.text), ['Hello there.', 'Hello there.']); assert.ok(l.words.some((w: { start: number }) => w.start === 7)); assert.ok(!l.words.some((w: { start: number }) => w.start === 0))
  assert.equal(spoken({ ...now, assets: [{ ...now.assets[0], library: 'lib-1' }] }, [{ id: 'lib-1', kind: 'effect' }]).length, 1)
  await post('/api/edit', { edits: ['plain', 'over', 'song'].map(id => ({ op: 'remove_audio', id })) }); await use('add_captions')
})
test('only one model is in memory, and it leaves after a quiet while', async () => {
  const [ear] = await pids('listen'); const r = await use('local_help', { instructions: 'Tidy it', transcript: true }); assert.ok(!r.error, r.text)
  assert.match(await log(), /job write .*\[0:03\] Cut this part\./); assert.ok(!alive(ear)); const [pen] = await pids('write'); await until(() => local.loaded === qwen.id); assert.ok(alive(pen))
  await until(() => !alive(pen)); await until(() => local.loaded === null)
  assert.deepEqual((await use('local_help', { instructions: 'List', text: 'a', list: true })).data.result, ['one', 'two'])
  // Long text goes through in parts.
  const long = await use('local_help', { instructions: 'Fix', text: 'word '.repeat(6000) }); assert.equal(long.data.result.split('\n').length, 3)
  await post('/api/settings', { localHelp: false }); assert.match((await use('local_help', { instructions: 'x', text: 'y' })).text, /turned off/); await post('/api/settings', { localHelp: true })
})
test('the local model can make effects and music for the Sound window', async () => {
  const zap = await post('/api/sound/compose', { maker: 'local', kind: 'effect', text: 'A zap', at: [{ start: 8 }] }); assert.equal(zap.status, 200, zap.data.error); assert.equal(zap.data.sounds[0].name, 'Zap')
  const calm = await post('/api/sound/compose', { maker: 'local', kind: 'music', text: 'Calm', seconds: 20, at: [{ start: 0, volume: 0.4 }] }); assert.equal(calm.status, 200, calm.data.error); assert.ok(Math.abs(calm.data.sounds[0].seconds - 20.3) < 0.1, calm.data.sounds[0].seconds)
  const p = await project(); assert.equal(p.audio.find((c: { name: string }) => c.name === 'Calm').duck, 14); await post('/api/undo'); await post('/api/undo')
  // Every choice it could make gives a tune that Cuelight accepts, up to the longest and fastest.
  for (const tempo of [60, 150]) for (const instrument of ['soft', 'pluck', 'bell', 'retro']) { const r = recipeSchema.parse(tuneFrom({ tempo, key: 'G', scale: 'major', instrument, chords: [1, 5, 6, 4], melody: [1, 2, 3, 4, 5, 6, 7, 8], drums: true }, 60).recipe); assert.ok(lengthOf(r) <= 60.4 && effort(r) <= 400, `${tempo} ${instrument} ${lengthOf(r)} ${effort(r)}`) }
  recipeSchema.parse(tuneFrom({}, 0.5).recipe); recipeSchema.parse(effectFrom({ parts: [{}] }, true).recipe)
})
test('it can only be the whole assistant after the warning was accepted', async () => {
  const no = await post('/api/settings', { provider: 'local' }); assert.equal(no.status, 400); assert.match(no.data.error, /weaker/)
  assert.equal((await post('/api/settings', { localAssistant: true, provider: 'local' })).status, 200); await until(() => talk.provider === 'local' && talk.account === 'plan')
  await chat('add hi')
  const p = await project(), l = p.layers.find((l: any) => l.type === 'text'); assert.deepEqual([l.text, l.start, l.duration, l.color], ['Hi', 1, 2, '#ff0000'])
  assert.match(await log(), /said Error: There is nothing with the id "nope".*voice/)
  assert.deepEqual(talk.messages[1].parts.map((x: any) => x.kind === 'step' ? x.step.state : x.text), ['done', 'failed', 'All done.', 'This did not work: Deleted nope. Try asking for it by itself.'])
  // Captions wait until the text model has finished, since both can't be loaded.
  await post('/api/edit', { edits: [{ op: 'remove_layer', id: 'captions' }] }); assert.match(await chat('add captions'), /Listened and added captions","state":"done"/); assert.equal((await project()).layers.filter((l: any) => l.type === 'captions').length, 1)
})
test('stopping ends the model at once, and the next request works', async () => {
  const sent = post('/api/assistant/send', { text: 'hang', playhead: 0 }); await until(async () => /hang/.test(await log())); const pid = (await pids('write')).at(-1)!
  await post('/api/assistant/stop'); await sent; await until(() => !alive(pid)); assert.equal(talk.notice, null)
  assert.match(await chat('again'), /All done/)
})
test('a model that goes silent is stopped, and says so', async () => {
  void post('/api/assistant/send', { text: 'hang', playhead: 0 }); await until(() => !talk.busy && talk.notice); assert.match(talk.notice.text, /got stuck/); assert.ok(!alive((await pids('write')).at(-1)!))
})
