// Generated sound: costs, limits, placement, and that the key stays secret. Uses a stand-in for ElevenLabs.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import WebSocket from 'ws'
import { ROOT } from '../server/paths.ts'
import { run } from '../server/ffmpeg.ts'
import { closeSounds, estimate, type SavedSound, type SoundState } from '../shared/sound.ts'
import { recipeSchema, RECIPES, render } from '../shared/synth.ts'
import { fakeElevenLabs, GOOD_KEY } from './fake-elevenlabs.ts'
import { freePort } from './port.ts'

const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`
let dir = '', eleven: Awaited<ReturnType<typeof fakeElevenLabs>>, server: ChildProcess, claude: Client, ws: WebSocket, wire = '', log = ''
const saved: unknown[] = []
const post = async (p: string, body = {}) => { const r = await fetch(BASE + p, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, data: await r.json() } }
const get = async (p: string) => (await fetch(BASE + p)).json()
const sound = () => get('/api/sound') as Promise<SoundState>
const made = () => eleven.seen.filter(s => /text-to-speech|sound-generation|music/.test(s.url))
const use = async (name: string, args = {}) => { const r = await claude.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }; return { error: !!r.isError, text: r.content[0].text, data: r.isError ? null : JSON.parse(r.content[0].text) } }
const click = { name: 'Mouse click', prompt: 'Crisp click', seconds: 0.5, at: [{ start: 1 }, { start: 2, volume: 0.3 }, { start: 3 }] }

async function start() {
  server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, CUELIGHT_PORT: String(PORT), CUELIGHT_PROJECTS: path.join(dir, 'p'), CUELIGHT_EXPORTS: path.join(dir, 'e'), CUELIGHT_SETTINGS: path.join(dir, 'settings.json'), CUELIGHT_ELEVENLABS: eleven.url } })
  // Plays the desktop app's part in keeping the key.
  server.on('message', (m: { saveKey?: string | null }) => { if ('saveKey' in m) { saved.push(m.saveKey); if (m.saveKey) server.send({ keySaved: true }) } })
  for (const s of [server.stdout!, server.stderr!]) s.on('data', d => { log += d })
  while (!log.includes('running')) if (server.exitCode !== null) throw new Error('server stopped: ' + log); else await new Promise(r => setTimeout(r, 30))
}
before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight sound ')); eleven = await fakeElevenLabs(); await start()
  ws = new WebSocket(`ws://127.0.0.1:${PORT}`); ws.on('message', d => { wire += d }); await new Promise(ok => ws.on('open', ok))
  claude = new Client({ name: 'test', version: '1' })
  await claude.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'server/mcp.ts')], env: { ...process.env as Record<string, string>, CUELIGHT_PORT: String(PORT) } }))
})
after(async () => { ws.close(); await claude.close(); await new Promise(r => { server.on('exit', r); server.kill() }); await eleven.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

/** Where a project is now: its folder has its name. */
const folder = async (id: string) => path.join(dir, 'p', (await get('/api/projects')).find((x: { id: string }) => x.id === id).folder)
test('without a key nothing is generated, and a refused key is not kept', async () => {
  const r = await use('create_sound_effects', { label: 'x', effects: [click] })
  assert.ok(r.error); assert.match(r.text, /not connected/)
  const bad = await post('/api/sound/key', { key: 'sk_wrong_0123456789abcdef' })
  assert.equal(bad.status, 400); assert.doesNotMatch(JSON.stringify(bad.data), /sk_wrong/); assert.equal((await sound()).account, 'none')
  assert.equal(saved.length, 0); assert.equal(made().length, 0)
})
test('sounds made with code are free, land on time, are kept, and need no key', async () => {
  const [name, recipe] = Object.entries(RECIPES)[0], n = made().length, r = await use('create_code_sounds', { label: 'Clicks', sounds: [{ name: 'Soft click', description: 'Dry mouse click', recipe, at: [{ start: 1 }, { start: 2.5, volume: 0.2 }] }] }); assert.ok(!r.error, name + r.text); assert.equal(r.data.creditsUsed, 0)
  const p = (await get('/api/state')).project; assert.deepEqual(p.audio.map((c: { start: number; volume: number }) => [c.start, c.volume]), [[1, 0.4], [2.5, 0.2]]); assert.equal(p.assets.length, 1)
  const again = await use('create_code_sounds', { label: 'Clicks', sounds: [{ name: 'Other name', recipe, at: [] }] }); assert.equal(again.data.sounds[0].assetId, r.data.sounds[0].assetId)
  const kept = (await sound()).library; assert.equal(kept.length, 1); assert.deepEqual([kept[0].name, kept[0].text, kept[0].kind], ['Soft click', 'Dry mouse click', 'effect']); assert.equal(made().length, n)
  assert.match((await use('create_code_sounds', { label: 'x', sounds: [{ name: 'Nothing', recipe: { parts: [{ volume: 0 }] }, at: [] }] })).text, /silent/)
  assert.match((await use('create_code_sounds', { label: 'x', sounds: [{ name: 'Long', recipe: { parts: [{ seconds: 1, repeat: 300, every: 30 }] }, at: [] }] })).text, /longer than 60/)
  await post('/api/sound/unsave', { id: kept[0].id }); await post('/api/undo'); await post('/api/undo')
})
test('every recipe in the guide makes a clean sound, the same one each time', () => {
  for (const [name, r] of Object.entries(RECIPES)) {
    const p = recipeSchema.parse(r), [L, R] = render(p), top = Math.max(...[L, R].map(c => c.reduce((m, v) => Math.max(m, Math.abs(v)), 0)))
    assert.ok(Math.abs(top - 0.84) < 0.001, `${name} ${top}`); assert.ok(L.every(Number.isFinite)); assert.ok(Math.abs(L.at(-1)!) < 0.001, name); assert.deepEqual(render(p)[0].slice(0, 500), L.slice(0, 500))
  }
  // A 440 Hz tone really is one, and a loop meets its own beginning.
  const [a] = render(recipeSchema.parse({ parts: [{ freq: 440, seconds: 1, hold: 0.9 }] })); let up = 0; for (let i = 1; i < 24000; i++) if (a[i - 1] < 0 && a[i] >= 0) up++; assert.ok(Math.abs(up - 220) <= 1)
  const [l] = render(recipeSchema.parse({ loop: true, parts: [{ freq: 100, seconds: 4, attack: 0, hold: 4 }] })); assert.ok(Math.abs(l[0] - l.at(-1)!) < 0.05)
})
test('connecting loads models, every page of voices, and credits', async () => {
  assert.equal((await post('/api/sound/key', { key: ` ${GOOD_KEY} ` })).status, 200)
  await new Promise(r => setTimeout(r, 100))
  const s = await sound()
  assert.deepEqual([s.account, s.saved, s.keyEnd, s.used, s.limit, s.prefs.speechModel, s.prefs.voice], ['ready', 'system', 'WXYZ', 1000, 10000, 'eleven_v4', 'v1'])
  assert.deepEqual(s.models.map(m => m.id), ['eleven_v4', 'eleven_v4_turbo', 'eleven_v3']); assert.deepEqual(s.voices.map(v => v.name), ['Juniper', 'Harlan', 'Moss'])
  assert.deepEqual(saved, [GOOD_KEY])
})
test('a voiceover costs exactly what was shown, for the chosen model and voice', async () => {
  await post('/api/sound/prefs', { speechModel: 'eleven_v4_turbo', voice: 'v2' })
  const text = 'It started as a joke 🎬.', before = await sound(), shown = estimate(before, { kind: 'speech', text })
  assert.deepEqual(shown, { credits: 12, exact: true })
  const r = await post('/api/sound/generate', { label: 'Add voiceover', items: [{ kind: 'speech', text, at: [{ start: 2 }] }] }), s = await sound()
  assert.equal(r.data.creditsUsed, 12); assert.equal(s.used! - before.used!, 12)
  const last = made().at(-1)!
  assert.equal(last.url, '/v1/text-to-speech/v2'); assert.equal(last.body.model_id, 'eleven_v4_turbo')
})
test('one effect is paid for once, placed many times, starts on time, and undoes together', async () => {
  const count = made().length, had = (await get('/api/state')).project.audio.length
  eleven.state.busy = 1
  const r = await use('create_sound_effects', { label: 'Add clicks', effects: [click] })
  assert.ok(!r.error, r.text); assert.equal(r.data.sounds[0].credits, 13)
  assert.equal(made().length - count, 2, 'one refusal, then one success')
  const p = (await get('/api/state')).project
  assert.equal(p.audio.length - had, 3); assert.deepEqual(p.audio.slice(-3).map((c: { start: number }) => c.start), [1, 2, 3])
  const asset = p.assets.find((a: { id: string }) => a.id === r.data.sounds[0].assetId)
  const pcm = (await run(['-i', path.join(await folder(p.id), 'assets', asset.file), '-t', '0.05', '-ac', '1', '-f', 's16le', '-'])).stdout
  let peak = 0; for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)))
  assert.ok(peak > 500, 'the silent start is trimmed')
  assert.equal(estimate(await sound(), { kind: 'effect', text: 'x', seconds: 2 }).credits, 52); assert.ok(estimate(await sound(), { kind: 'effect', text: 'x', seconds: 2 }).exact)
  await post('/api/undo'); assert.equal((await get('/api/state')).project.audio.length, had)
})
test('music is instrumental and the length asked for', async () => {
  const r = await use('create_music', { label: 'Add music', name: 'Bed', prompt: 'Warm lo-fi', seconds: 6, volume: 0.2 })
  assert.ok(!r.error, r.text)
  const { body } = made().at(-1)!
  assert.deepEqual([body.music_length_ms, body.force_instrumental, body.model_id], [6000, true, 'music_v2_5'])
  assert.equal((await get('/api/state')).project.audio.at(-1).volume, 0.2)
})
test('one failure keeps the sounds that worked, and no more than two run at once', async () => {
  eleven.state.most = 0
  const e = (name: string, prompt: string, start: number) => ({ name, prompt, seconds: 0.5, at: [{ start }] })
  const r = await use('create_sound_effects', { label: 'Mix', effects: [e('A', 'a', 1), e('B', 'fail please', 2), e('C', 'c', 3), e('D', 'd', 4)] })
  assert.deepEqual(r.data.sounds.map((s: { error?: string }) => !!s.error), [false, true, false, false]); assert.ok(eleven.state.most <= 2)
})
test('it refuses to pass the credits left or the limit for one request', async () => {
  const count = made().length
  await post('/api/sound/prefs', { cap: 50 })
  const capped = await use('create_voiceover', { label: 'x', lines: [{ name: 'Long', text: 'a'.repeat(300), start: 0 }] })
  assert.ok(capped.error); assert.match(capped.text, /limit of 50/)
  await post('/api/sound/prefs', { cap: 5000 }); eleven.state.used = 9990; await post('/api/sound/refresh')
  const over = await post('/api/sound/generate', { items: [{ kind: 'speech', text: 'a'.repeat(100) }] })
  assert.equal(over.status, 400); assert.match(over.data.error, /10 are left/)
  const both = await post('/api/sound/generate', { items: [{ kind: 'speech', text: 'a'.repeat(12) }, { kind: 'speech', text: 'b'.repeat(12) }, { kind: 'speech', text: 'c'.repeat(12) }] })
  assert.equal(both.data.sounds.filter((s: { error?: string }) => s.error).length, 2, 'sounds made together share what is left')
  assert.equal(made().length - count, 1); eleven.state.used = 2000; await post('/api/sound/refresh')
})
test('a project cannot be swapped while a paid sound is on its way', async () => {
  eleven.state.wait = 500
  const job = post('/api/sound/generate', { items: [{ kind: 'effect', text: 'x', seconds: 1 }] }); await new Promise(r => setTimeout(r, 200))
  assert.equal((await post('/api/projects/create', { name: 'Other' })).status, 400); await job; eleven.state.wait = 40
})
test('a limited key still works and says what is missing', async () => {
  eleven.state.deny = 'subscription'; await post('/api/sound/refresh')
  assert.deepEqual((await sound()).missing, ['User']); eleven.state.deny = ''; await post('/api/sound/refresh'); assert.deepEqual((await sound()).missing, [])
})
test('the key never reaches the page, Claude, the log or a file', async () => {
  const info = await use('sound_info'); assert.equal(info.data.connected, true)
  for (const [where, text] of [['page', wire], ['log', log], ['state', JSON.stringify(await sound())], ['Claude', info.text + (await use('get_project')).text]]) assert.ok(!text.includes(GOOD_KEY), where)
  for (const f of await readdir(dir, { recursive: true, withFileTypes: true })) if (f.isFile()) assert.ok(!(await readFile(path.join(f.parentPath, f.name))).includes(GOOD_KEY), f.name)
  await post('/api/sound/forget'); assert.equal((await sound()).account, 'none'); assert.equal(saved.at(-1), null)
})
test('a deleted file takes its clips along, comes back with undo, and leaves the disk once the project closes', async () => {
  const state = () => get('/api/state'), up = async (name: string) => (await fetch(`${BASE}/api/assets?name=${name}`, { method: 'POST', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="red"/></svg>' })).json()
  const before = (await state()).project, a = await up('one.svg')
  const files = async () => (await readdir(path.join(await folder(before.id), 'assets'))).filter(f => f.startsWith(a.id)).length
  await post('/api/edit', { edits: [{ op: 'add_layer', layer: { type: 'image', id: 'pic', assetId: a.id } }, { op: 'set_project', patch: { background: { assetId: a.id } } }], label: 'Use it' })
  assert.equal((await post('/api/edit', { edits: [{ op: 'remove_asset', id: a.id }], label: 'Delete' })).status, 200)
  let p = (await state()).project; assert.deepEqual([p.assets.some((x: { id: string }) => x.id === a.id), p.layers.some((l: { id: string }) => l.id === 'pic'), p.settings.background.assetId], [false, false, ''])
  const b = await up('two.svg'); await post('/api/undo'); p = (await state()).project
  assert.ok([a.id, b.id].every(id => p.assets.some((x: { id: string }) => x.id === id))); assert.equal(p.settings.background.assetId, a.id); assert.ok(await files())
  await post('/api/redo'); p = (await state()).project; assert.deepEqual([a.id, b.id].map(id => p.assets.some((x: { id: string }) => x.id === id)), [false, true]); assert.ok(await files())
  await post('/api/projects/create', { name: 'Other' }); assert.equal(await files(), 0); await post('/api/projects/open', { id: before.id })
})
test('projects can be renamed, copied, pictured and deleted', async () => {
  const now = (await get('/api/state')).project, list = () => get('/api/projects') as Promise<{ id: string; name: string }[]>
  const { data: c } = await post('/api/projects/duplicate', { id: now.id }); await post('/api/projects/rename', { id: c.id, name: 'Second take' })
  assert.equal((await list()).find(x => x.id === c.id)?.name, 'Second take'); assert.equal((await get('/api/state')).project.id, now.id)
  assert.deepEqual(await readdir(path.join(await folder(c.id), 'assets')).then(f => f.sort()), await readdir(path.join(await folder(now.id), 'assets')).then(f => f.sort()))
  assert.equal((await fetch(`${BASE}/api/projects/thumb?id=${c.id}`)).headers.get('content-type'), 'image/jpeg')
  assert.equal((await post('/api/projects/delete', { id: '../p' })).status, 400)
  await post('/api/projects/open', { id: c.id }); await post('/api/projects/delete', { id: c.id })
  assert.ok(!(await list()).some(x => x.id === c.id)); assert.notEqual((await get('/api/state')).project.id, c.id); assert.equal((await readdir(path.join(dir, 'p', 'Deleted projects'))).length, 1)
  await post('/api/projects/open', { id: now.id })
})
test('a new project starts with no files, and can copy some from another', async () => {
  const get = async (u: string) => (await fetch(`${BASE}${u}`)).json(), svg = (name: string) => post('/api/assets/svg', { name, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>' })
  await post('/api/projects/create', { name: 'Lender' }); const lender = (await get('/api/state')).project.id; await svg('One'); await svg('Two')
  await post('/api/projects/create', { name: 'Borrower' }); const now = (await get('/api/state')).project; assert.deepEqual(now.assets, [])
  const list = await get(`/api/projects/assets?id=${lender}`); assert.equal(list.length, 2)
  assert.equal((await fetch(`${BASE}/api/projects/media?id=${lender}&file=${list[0].file}`)).status, 200); assert.notEqual((await fetch(`${BASE}/api/projects/media?id=${lender}&file=${encodeURIComponent('../project.json')}`)).status, 200)
  await post('/api/assets/from-project', { id: lender, assets: [list[0].id] })
  const got = (await get('/api/state')).project.assets; assert.equal(got.length, 1); assert.equal(got[0].name, list[0].name); assert.notEqual(got[0].id, list[0].id)
  await post('/api/projects/delete', { id: lender }); assert.equal((await fetch(`${BASE}/media/${got[0].file}`)).status, 200)
})
test('generated sounds are kept for every project, and using one again is free', async () => {
  eleven.state.used = 1000; await post('/api/sound/key', { key: GOOD_KEY }); await post('/api/projects/create', { name: 'First' })
  const door = { name: 'Door', prompt: 'Heavy door shuts', seconds: 1, at: [{ start: 1 }] }, n = made().length
  const first = await use('create_sound_effects', { label: 'Door', effects: [door] }); assert.ok(!first.error, first.text); assert.equal(made().length, n + 1)
  const kept = (await sound()).library.find(x => x.text === door.prompt)!; assert.deepEqual([kept.name, kept.kind], ['Door', 'effect'])
  await post('/api/projects/create', { name: 'Second' }); const used = (await sound()).used
  // The same request again, then a search and a placement, then the same one twice: one file, nothing generated.
  const again = await use('create_sound_effects', { label: 'Door', effects: [{ ...door, prompt: ' heavy  door shuts ' }] }); assert.deepEqual([again.data.sounds[0].fromLibrary, again.data.creditsUsed], [true, 0])
  const found = await use('sound_library', { search: 'DOOR heavy' }); assert.deepEqual(found.data.sounds.map((x: { id: string }) => x.id), [kept.id])
  assert.ok(!(await use('use_saved_sounds', { label: 'Doors', sounds: [{ id: kept.id, at: [{ start: 2 }, { start: 3, volume: 0.2 }] }] })).error)
  const p = (await get('/api/state')).project; assert.equal(p.assets.length, 1); assert.deepEqual(p.audio.map((c: { start: number }) => c.start), [1, 2, 3])
  assert.equal(made().length, n + 1); assert.equal((await sound()).used, used)
  assert.equal((await fetch(`${BASE}/library/${kept.id}`)).status, 200); assert.equal((await fetch(`${BASE}/library/library.json`)).status, 404); assert.equal((await fetch(`${BASE}/library/..%2Fsettings.json`)).status, 404)
  // A person pressing Generate wants another take.
  await post('/api/sound/generate', { items: [{ kind: 'effect', text: door.prompt, seconds: 1 }] }); assert.equal(made().length, n + 2)
  // Deleting it leaves the project's own copy alone, and saving that copy brings it back once.
  const size = (await sound()).library.length
  assert.equal((await post('/api/sound/unsave', { id: kept.id })).status, 200); assert.equal((await sound()).library.length, size - 1); assert.equal((await fetch(`${BASE}/media/${p.assets[0].file}`)).status, 200)
  assert.ok((await use('use_saved_sounds', { label: 'x', sounds: [{ id: kept.id, at: [{ start: 1 }] }] })).error)
  const back = (await post('/api/sound/save', { assetId: p.assets[0].id })).data; assert.equal((await post('/api/sound/save', { assetId: p.assets[0].id })).data.id, back.id); assert.equal((await sound()).library.length, size)
})
test('the library finds sounds described in other words, closest first', () => {
  const list = [['Whoosh', 'Fast airy whoosh'], ['Click', 'Single crisp button click, dry'], ['Mouse', 'Soft mouse click on a laptop'], ['Keys', 'Someone types on a keyboard']].map(([name, text]) => ({ id: name, name, text }) as SavedSound), ids = (q: string) => closeSounds(list, q).map(x => x.id)
  assert.deepEqual(ids('mouse clicks'), ['Mouse', 'Click']); assert.deepEqual(ids('the sound of typing'), ['Keys']); assert.deepEqual(ids('thunder'), []); assert.equal(ids('').length, 4)
})
test('a saved sound that does not fit is replaced by a better one, and both stay in the library', async () => {
  await post('/api/projects/create', { name: 'Swap' }); const n = made().length, at = [{ start: 1, volume: 0.4 }, { start: 2, volume: 0.4 }], size = (await sound()).library.length
  const old = await use('create_sound_effects', { label: 'Click', effects: [{ name: 'Heavy switch', prompt: 'Heavy metal switch', seconds: 0.5, at }] }), clips = (await get('/api/state')).project.audio.map((c: { id: string }) => c.id)
  const better = await use('create_sound_effects', { label: 'Softer click', effects: [{ name: 'Soft laptop click', prompt: 'Soft laptop click, light plastic, not metallic', seconds: 0.5, at }] })
  const r = await use('edit_project', { label: 'Take the old clicks out', edits: clips.map((id: string) => ({ op: 'remove_audio', id })) }); assert.ok(!r.error, r.text)
  const p = (await get('/api/state')).project; assert.deepEqual(p.audio.map((c: { assetId: string; start: number; volume: number }) => [c.assetId, c.start, c.volume]), at.map(x => [better.data.sounds[0].assetId, x.start, x.volume]))
  assert.notEqual(old.data.sounds[0].assetId, better.data.sounds[0].assetId); assert.equal(made().length, n + 2); assert.equal((await sound()).library.length, size + 2)
  assert.deepEqual((await use('sound_library', { search: 'laptop clicks' })).data.sounds[0].name, 'Soft laptop click')
})
test('projects move to a new folder without overwriting, exports follow, and a missing folder is survived', async () => {
  const now = (await get('/api/state')).project, spot = path.join(dir, 'new é'), n = (await get('/api/projects')).length
  assert.equal((await post('/api/folders', { kind: 'projects', path: path.join(dir, 'p', 'in') })).status, 400); assert.equal((await post('/api/folders', { kind: 'projects', path: 'relative' })).status, 400)
  const blocked = (await get('/api/projects')).find((x: { id: string }) => x.id !== now.id).folder; await mkdir(path.join(spot, blocked), { recursive: true }); await writeFile(path.join(spot, blocked, 'mine.txt'), 'keep')
  assert.deepEqual((await post('/api/folders', { kind: 'projects', path: spot, move: true })).data, { left: 0 })
  assert.equal(await readFile(path.join(spot, blocked, 'mine.txt'), 'utf8'), 'keep'); assert.ok((await readdir(path.join(spot, `${blocked} 2`))).includes('project.json')); assert.deepEqual((await readdir(path.join(spot, blocked))), ['mine.txt'])
  assert.equal((await get('/api/projects')).length, n); assert.equal((await get('/api/state')).project.id, now.id)
  await post('/api/folders', { kind: 'exports', path: path.join(dir, 'videos') }); await post('/api/edit', { edits: [{ op: 'set_project', patch: { width: 320, height: 180, duration: 0.5 } }], label: 'Small' })
  await post('/api/export', {}); let x; do { await new Promise(r => setTimeout(r, 100)); x = (await get('/api/state')).exporting } while (x.status === 'running')
  assert.equal(x.status, 'done', x.error); assert.equal(path.dirname(x.file), path.join(dir, 'videos'))
  await new Promise(r => { server.on('exit', r); server.kill() }); await rename(spot, spot + ' away'); log = ''; await start()
  assert.notEqual((await get('/api/state')).project.id, now.id)
  await new Promise(r => { server.on('exit', r); server.kill() }); await rename(spot + ' away', spot); log = ''; await start()
  assert.equal((await get('/api/projects')).length, n)
  assert.equal((await post('/api/folders', { kind: 'projects', path: null })).status, 200)
})
test('app settings apply to new projects, ignore nonsense, and share a file with sound choices', async () => {
  await post('/api/settings', { size: '1080x1920', fps: 30, length: 12, theme: 'plum', accent: 'javascript:x', tips: false }); await post('/api/projects/create', { name: 'Tall' })
  const s = (await get('/api/state')).project.settings; assert.deepEqual([s.width, s.height, s.fps, s.duration], [1080, 1920, 30, 12])
  const file = JSON.parse(await readFile(path.join(dir, 'settings.json'), 'utf8')); assert.deepEqual([file.app.theme, file.app.accent, file.app.tips, file.sound.voice], ['plum', '#ffbe55', false, 'v2'])
})
test('a saved key reconnects after a restart, with the same choices', async () => {
  const kept = (await sound()).library; assert.ok(kept.length)
  await new Promise(r => { server.on('exit', r); server.kill() }); log = ''; await start(); server.send({ key: GOOD_KEY })
  assert.deepEqual((await sound()).library, kept)
  let s = await sound(); for (let i = 0; i < 60 && s.account !== 'ready'; i++) { await new Promise(r => setTimeout(r, 50)); s = await sound() }
  assert.deepEqual([s.account, s.saved, s.prefs.speechModel, s.prefs.voice], ['ready', 'system', 'eleven_v4_turbo', 'v2'])
})
