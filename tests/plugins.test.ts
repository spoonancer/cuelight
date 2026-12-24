// Installs, updates and runs plugins on the real server, including ones that are broken or mean harm. A small stand-in plays GitHub.
import assert from 'node:assert/strict'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { allowed, repo } from '../server/plugins.ts'
import { ROOT } from '../server/paths.ts'
import { pluginIn, tar, untar, type Entry } from '../server/unpack.ts'
import { sound } from '../shared/layout.ts'
import { AI_PROMPT, fill, readManifest, wants } from '../shared/plugins.ts'
import { freePort } from './port.ts'

const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`, YOU = { Origin: `http://localhost:${PORT}` }
let dir = '', server: ChildProcess, github: http.Server, claude: Client, site: http.Server
const shelf = new Map<string, Entry[]>(), entry = (name: string, data: string | object) => ({ name, data: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) })
const base = (id: string, more: object = {}) => ({ cuelight: 1, id, name: id, version: '1.0.0', ...more })
const post = async (p: string, body: object = {}, headers: Record<string, string> = YOU) => { const r = await fetch(BASE + p, { method: 'POST', body: JSON.stringify(body), headers }); return { status: r.status, data: await r.json() } }
const list = async () => (await fetch(`${BASE}/api/plugins`)).json() as Promise<{ id: string; on: boolean; problem: string; update: string; asks: { key: string }[]; manifest: { version: string } }[]>
const one = async (id: string) => (await list()).find(p => p.id === id)!
const state = async () => (await fetch(`${BASE}/api/state`)).json()
const listen = (s: http.Server) => new Promise<number>(ok => s.listen(0, '127.0.0.1', () => ok((s.address() as { port: number }).port)))
async function install(id: string, files: Entry[]) { shelf.set(id, files); const s = await post('/api/plugins/stage', { link: `https://github.com/someone/${id}` }); assert.equal(s.status, 200, s.data.error); const a = await post('/api/plugins/accept', { token: s.data.token }); assert.equal(a.status, 200, a.data.error); return s.data }
async function example(name: string) { const root = path.join(ROOT, 'examples/plugins', name), out: Entry[] = []; for (const f of await readdir(root)) if (f !== 'preview') out.push({ name: f, data: await readFile(path.join(root, f)) }); return out }

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight plugins '))
  github = http.createServer((q, r) => {
    const [, , name, kind, ...rest] = q.url!.split('/').map(decodeURIComponent), files = shelf.get(name)
    if (!files) { r.statusCode = 404; return r.end() }
    if (kind === 'tar.gz') return r.end(tar(files.map(f => ({ ...f, name: `${name}-abc123/${f.name}` }))))
    const f = files.find(f => f.name === rest.join('/')); r.statusCode = f ? 200 : 404; r.end(f?.data)
  })
  site = http.createServer((q, r) => { if (q.url === '/away') { r.statusCode = 302; r.setHeader('Location', `http://127.0.0.1:${PORT}/api/state`); return r.end() } r.end(`hello ${q.headers.cookie ?? ''}`) })
  const hub = await listen(github)
  server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { env: { ...process.env, CUELIGHT_PORT: String(PORT), CUELIGHT_PROJECTS: path.join(dir, 'projects'), CUELIGHT_EXPORTS: path.join(dir, 'exports'), CUELIGHT_SETTINGS: path.join(dir, 'app/settings.json'), CUELIGHT_GITHUB: `http://127.0.0.1:${hub}`, CUELIGHT_CLAUDE: path.join(ROOT, 'tests/fake-claude.ts'), CLAUDE_CONFIG_DIR: dir, SOME_API_KEY: 'hidden' }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise<void>((ok, no) => { server.stdout!.on('data', d => String(d).includes('running') && ok()); server.on('exit', () => no(new Error('server stopped'))) })
  claude = new Client({ name: 'test', version: '1' })
  await claude.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'server/mcp.ts')], env: { ...process.env as Record<string, string>, CUELIGHT_PORT: String(PORT) } }))
})
after(async () => { await claude?.close(); github.close(); site.close(); await new Promise<void>(r => { server.removeAllListeners('exit'); server.on('exit', () => r()); server.kill() }); await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })
const use = async (name: string, args = {}) => await claude.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }

test('plugin.json is checked, and says in words what is wrong', () => {
  assert.throws(() => readManifest('{'), /not valid JSON/)
  assert.throws(() => readManifest(JSON.stringify(base('Bad Id'))), /lowercase/)
  assert.throws(() => readManifest(JSON.stringify(base('x', { layers: [{ id: 'a', name: 'A' }] }))), /visuals/)
  assert.throws(() => readManifest(JSON.stringify(base('x', { visuals: '../../secret.js' }))), /inside the plugin/)
  assert.throws(() => readManifest(JSON.stringify(base('x', { cuelight: 2 }))), /newer version/)
  assert.throws(() => readManifest(JSON.stringify(base('x', { tools: [{ id: 't', name: 'T', about: 'does' }] }))), /background/)
  const m = readManifest(JSON.stringify(base('x', { background: 'b.js', access: { websites: ['api.example.com'] } })))
  assert.deepEqual(wants(m).map(w => w.key), ['background', 'website:api.example.com'])
  const fields = [{ key: 'n', kind: 'number' as const, about: '', min: 1, max: 5, default: 2 }, { key: 'c', kind: 'choice' as const, about: '', options: ['a', 'b'] }]
  assert.deepEqual(fill(fields, { n: 99, c: 'z', extra: 1 }), { n: 5, c: 'a' }); assert.deepEqual(fill(fields, { n: NaN }), { n: 2, c: 'a' })
})

test('a packed file can only put files in its own folder', () => {
  assert.deepEqual(untar(tar([entry('a/b.txt', 'hi')])).map(f => [f.name, f.data.toString()]), [['a/b.txt', 'hi']])
  for (const name of ['../out.txt', 'a/../../out.txt', '/etc/out', 'C:/out', 'a\\..\\out']) assert.throws(() => untar(tar([entry(name, 'x')])), /outside its own folder/, name)
  // A link in the file is left out.
  const h = Buffer.alloc(1536); h.write('link'); h.write('00000000000\0', 124); h.write('2', 156); h.write('/etc/passwd', 157); h.write('ustar\0', 257); assert.deepEqual(untar(gzipSync(h)), [])
  assert.throws(() => untar(gzipSync(Buffer.alloc(3e6)), 1e6), /too large/); assert.throws(() => untar(Buffer.from('not it')), /not a plugin/)
  assert.throws(() => pluginIn([entry('a/plugin.json', base('a')), entry('b/plugin.json', base('b'))]), /several plugins/)
  assert.throws(() => pluginIn([entry('plugin.json', base('a', { script: 's.js' }))]), /s\.js, which isn't there/)
})

test('links to GitHub are understood, and other links are not', () => {
  assert.deepEqual([repo('https://github.com/a/b')!.folder, repo('a/b')!.name, repo('https://github.com/a/b.git')!.name], ['', 'b', 'b'])
  assert.deepEqual({ ...repo('https://github.com/a/b/tree/main/examples/c/'), url: '' }, { owner: 'a', name: 'b', ref: 'main', folder: 'examples/c', url: '' })
  for (const bad of ['https://example.com/a/b', 'https://example.com/github.com/a/b', 'hello', 'https://github.com/a', 'file:///etc/passwd', 'https://github.com/a/b/tree/main/../../x', 'https://github.com/a/b/tree/main/%zz']) assert.equal(repo(bad), null, bad)
})

test('websites have to be agreed to by name', () => {
  const m = readManifest(JSON.stringify(base('x', { access: { websites: ['api.example.com', '*.site.org', 'localhost:9000'] } }))), no = (u: string) => allowed(m, new URL(u))
  assert.equal(no('https://api.example.com/x'), ''); assert.equal(no('https://a.site.org'), ''); assert.equal(no('http://localhost:9000'), '')
  for (const u of ['http://api.example.com', 'https://example.com', 'https://api.example.com.evil.com', 'https://site.org.evil.com', 'https://evilsite.org', 'https://api.example.com:8443', 'http://localhost:9001', 'http://127.0.0.1:9000', 'file:///etc/passwd']) assert.ok(no(u), u)
  // A website whose name only starts like this computer's address is a website.
  const odd = readManifest(JSON.stringify(base('x', { access: { websites: ['127.evil.com'] } }))); assert.match(allowed(odd, new URL('http://127.evil.com')), /https/); assert.equal(allowed(odd, new URL('https://127.evil.com')), '')
})

test('only a person can add a plugin, after seeing what it asks for', async () => {
  shelf.set('mono', (await example('charts')).map(f => ({ ...f, name: `plugins/charts/${f.name}` })))
  const link = 'https://github.com/someone/mono/tree/main/plugins/charts'
  for (const p of ['stage', 'accept', 'turn', 'allow', 'remove', 'update']) assert.match((await post(`/api/plugins/${p}`, { link }, {})).data.error, /Only the person/, p)
  const s = await post('/api/plugins/stage', { link }); assert.equal(s.data.manifest.name, 'Charts'); assert.deepEqual(s.data.asks, []); assert.equal((await list()).length, 0)
  assert.equal((await post('/api/plugins/accept', { token: 'made-up' })).status, 400)
  await post('/api/plugins/accept', { token: s.data.token }); assert.equal((await one('charts')).on, true)
  assert.match((await post('/api/plugins/stage', { link: 'https://github.com/someone/nothing' })).data.error, /Nothing was found/)
  // The files people can fetch end at the plugin's folder.
  assert.equal((await fetch(`${BASE}/plugin/charts/visuals.js`)).status, 200)
  await symlink(path.join(dir, 'app'), path.join(dir, 'app/plugins/charts/up'))
  for (const p of ['..%2f..%2fsettings.json', 'up/settings.json', '%2e%2e/%2e%2e/settings.json']) assert.equal((await fetch(`${BASE}/plugin/charts/${p}`)).status, 404, p)
})

test('an assistant learns about plugins, and gets clear answers when it is wrong', async () => {
  assert.match((await use('get_guide')).content[0].text, /layer charts\/bars: Bars that grow/)
  const bad = await use('edit_project', { label: 'x', edits: [{ op: 'add_layer', layer: { type: 'plugin', use: 'charts/pie' } }] }); assert.ok(bad.isError); assert.match(bad.content[0].text, /charts\/bars, charts\/counter/)
  await use('edit_project', { label: 'Add chart', edits: [{ op: 'add_layer', layer: { id: 'c', type: 'plugin', use: 'charts/bars', props: { title: 'Sales' } } }] })
  const l = (await state()).project.layers.find((l: { id: string }) => l.id === 'c'); assert.deepEqual([l.w, l.h, l.duration, l.name], [1200, 700, 6, 'Bar chart'])
  await use('edit_project', { label: 'Change', edits: [{ op: 'update_layer', id: 'c', patch: { props: { unit: '%' } } }] })
  assert.deepEqual((await state()).project.layers.find((l: { id: string }) => l.id === 'c').props, { title: 'Sales', unit: '%' })
})

test('a video that needs a plugin that is off is not exported without it', async () => {
  await post('/api/plugins/turn', { id: 'charts', on: false })
  assert.match((await post('/api/export', {})).data.error, /charts/)
  assert.ok(((await post('/api/check')).data as { text: string }[]).some(f => /"charts" is turned off/.test(f.text)))
  await post('/api/plugins/turn', { id: 'charts', on: true }); await post('/api/undo', {}); await post('/api/undo', {})
})

test('background code works, without keys, and only does what was agreed to', async () => {
  const port = await listen(site), code = `
export const commands = { hi: ({ time }) => 'Hello ' + time }
export const tools = { words: { } , env: () => Object.keys(process.env).filter(k => /CUELIGHT|KEY|CLAUDE/.test(k)), title: async ({ text }, c) => { await c.edit([{ op: 'add_layer', layer: { type: 'text', text } }], 'Title'); return 'Added ' + text }, crash: () => process.exit(3) }
export const calls = {
  save: async (_, c) => [await c.saveFile('note.txt', 'one'), await c.saveFile('note.txt', 'two'), await c.saveFile('../../escape.txt', 'x')],
  program: (_, c) => c.saveFile('run.command', 'x'), get: async (u, c) => (await c.fetch(u)).text(),
  store: async (_, c) => { await c.store.set('a', { b: 1 }); await c.store.set('__proto__', { bad: 1 }); return [await c.store.get('a'), {}.bad ?? null] },
  odd: (_, c) => c.importFile('x.exe', 'zz'), throws: () => { throw new Error('oh no') } }`
  const m = base('helper', { background: 'b.js', commands: [{ id: 'hi', name: 'Hi' }], tools: [{ id: 'env', name: 'Env', about: 'x', input: [], changes: false }, { id: 'title', name: 'Title', about: 'Adds a title', input: [{ key: 'text', kind: 'text' }] }, { id: 'crash', name: 'Crash', about: 'x' }], access: { edit: true, save: true, websites: [`127.0.0.1:${port}`] } })
  const s = await install('helper', [entry('plugin.json', m), entry('b.js', code)]); assert.ok(s.asks.find((a: { risky?: boolean }) => a.risky))
  const run = (kind: string, name: string, input: unknown = {}) => post('/api/plugins/run', { id: 'helper', kind, name, input })
  assert.equal((await run('commands', 'hi', { time: 3 })).data.value, 'Hello 3')
  assert.deepEqual((await run('tools', 'env')).data.value, [])
  assert.deepEqual((await run('calls', 'save')).data.value, ['note.txt', 'note 2.txt', 'escape.txt']); assert.ok(!existsSync(path.join(dir, 'escape.txt'))); assert.ok(existsSync(path.join(dir, 'exports/escape.txt')))
  assert.match((await run('calls', 'program')).data.error, /can't save \.command/)
  assert.deepEqual((await run('calls', 'store')).data.value, [{ b: 1 }, null])
  assert.match((await run('calls', 'odd')).data.error, /not a supported format/); assert.match((await run('calls', 'throws')).data.error, /oh no/); assert.match((await run('calls', 'nope')).data.error, /no calls\.nope/)
  assert.equal((await run('calls', 'get', `http://127.0.0.1:${port}/`)).data.value, 'hello ')
  assert.match((await run('calls', 'get', 'https://example.com')).data.error, /may not use example\.com/); assert.match((await run('calls', 'get', `http://127.0.0.1:${port}/away`)).data.error, /may not use/)
  // The assistant gets its tools while it is connected.
  for (let i = 0; i < 60 && !(await claude.listTools()).tools.some(t => t.name === 'plugin_helper_title'); i++) await new Promise(r => setTimeout(r, 250))
  assert.match((await use('plugin_helper_title', { text: 'Hey' })).content[0].text, /Added Hey/)
  const { log } = await state(); assert.deepEqual([log.at(-1).source, log.at(-1).label], ['claude', 'helper: Title'])
  // A crash is told, and the next use starts it again.
  assert.ok((await run('tools', 'crash')).data.error); assert.match((await one('helper')).problem, /stopped/); assert.equal((await run('commands', 'hi', { time: 4 })).data.value, 'Hello 4')
})

test('a plugin without access is refused everything', async () => {
  await install('nosy', [entry('plugin.json', base('nosy', { script: 's.js', commands: [{ id: 'x', name: 'X' }] })), entry('s.js', '')])
  for (const [what, args] of [['project', []], ['edit', [[{ op: 'set_project', patch: { name: 'x' } }]]], ['frame', [0]], ['saveFile', ['a.txt', 'x']], ['importFile', ['a.png', 'x']], ['exportVideo', [{}]], ['fetch', ['https://example.com']], ['asset', ['../plugin.json']], ['constructor', []], ['quit', []]] as [string, unknown[]][]) assert.equal((await post('/api/plugins/ask', { id: 'nosy', what, args })).status, 400, what)
  assert.match((await post('/api/plugins/run', { id: 'nosy', kind: 'commands', name: 'x', input: {} })).data.error, /window has to be open/)
  await post('/api/plugins/turn', { id: 'nosy', on: false }); assert.match((await post('/api/plugins/ask', { id: 'nosy', what: 'storeGet', args: ['a'] })).data.error, /turned off/)
})

test('an update that wants more is asked about, and one that does not just happens', async () => {
  const v = (version: string, more = {}) => [entry('plugin.json', base('grows', { version, script: 's.js', ...more })), entry('s.js', '')]
  await install('grows', v('1.0.0')); shelf.set('grows', v('1.1.0')); await post('/api/plugins/look')
  assert.equal((await one('grows')).update, '1.1.0'); assert.deepEqual((await post('/api/plugins/update', { id: 'grows' })).data, { done: '1.1.0' }); assert.equal((await one('grows')).update, '')
  shelf.set('grows', v('2.0.0', { access: { edit: true } }))
  const { data } = await post('/api/plugins/update', { id: 'grows' }); assert.deepEqual(data.ask.asks.map((a: { key: string }) => a.key), ['edit']); assert.equal((await one('grows')).manifest.version, '1.1.0')
  await post('/api/plugins/accept', { token: data.ask.token }); assert.equal((await one('grows')).manifest.version, '2.0.0')
  await post('/api/plugins/remove', { id: 'grows' }); assert.equal(await one('grows'), undefined); assert.ok(!existsSync(path.join(dir, 'app/plugins/grows')))
})

test('a folder being worked on loads again, survives mistakes, and is never deleted', async () => {
  const work = path.join(dir, 'my work'); await mkdir(work); const save = (m: object | string) => writeFile(path.join(work, 'plugin.json'), typeof m === 'string' ? m : JSON.stringify(m))
  await save(base('mine')); const s = await post('/api/plugins/stage', { folder: work }); await post('/api/plugins/accept', { token: s.data.token })
  const until = async (f: (p: Awaited<ReturnType<typeof one>>) => boolean) => { for (let i = 0; i < 80; i++) { if (f(await one('mine'))) return; await new Promise(r => setTimeout(r, 100)) } assert.fail(JSON.stringify(await one('mine'))) }
  await new Promise(r => setTimeout(r, 300)); await save(base('mine', { version: '1.2.0' })); await until(p => p.manifest.version === '1.2.0')
  await save('{ half'); await until(p => /not valid JSON/.test(p.problem)); assert.equal((await one('mine')).manifest.version, '1.2.0')
  // More access than before stops it until the person agrees.
  await save(base('mine', { access: { edit: true } })); await until(p => p.asks.length === 1); await post('/api/plugins/allow', { id: 'mine' }); await until(p => !p.asks.length)
  await post('/api/plugins/remove', { id: 'mine' }); assert.ok(existsSync(path.join(work, 'plugin.json')))
})

test('projects with a character from before still open, with everything kept', async () => {
  const folder = path.join(dir, 'projects/old one'), now = (await state()).project; await mkdir(path.join(folder, 'assets'), { recursive: true })
  await writeFile(path.join(folder, 'project.json'), JSON.stringify({ ...now, id: 'old-one', version: 6, layers: [{ id: 'sam', type: 'character', name: 'Sam', start: 0, duration: 4, x: 500, y: 500, cast: { hair: { style: 'long' } }, poses: [] }, { id: 't', type: 'text', text: 'Hi' }] }))
  const r = await post('/api/projects/open', { id: 'old-one' }); assert.equal(r.status, 200, r.data.error)
  const { project: p } = await state(); assert.equal(p.id, 'old-one'); const l = p.layers.find((l: { id: string }) => l.id === 'sam')
  assert.deepEqual([l.type, l.hidden, l.name, p.layers.length], ['plugin', true, 'Sam', 2]); assert.match(l.props.character, /long/)
})

test('layouts from before lose panels that are gone, and keep the ones of plugins', () => {
  const leaf = (id: string, ...views: string[]) => ({ type: 'leaf', data: { id, views, activeView: views[0] }, size: 100 }), panel = (id: string) => ({ id, contentComponent: id.startsWith('plugin:') ? 'plugin' : id })
  const j = { grid: { root: { type: 'branch', data: [leaf('1', 'characters', 'media'), { type: 'branch', data: [leaf('2', 'characters')] }, leaf('3', 'plugin:chapters/list')] } }, floatingGroups: [{ data: { views: ['characters'], id: '4' } }], panels: Object.fromEntries(['characters', 'media', 'plugin:chapters/list'].map(id => [id, panel(id)])), activeGroup: '2' }
  const s = sound(JSON.stringify(j)) as unknown as typeof j; assert.deepEqual(Object.keys(s.panels), ['media', 'plugin:chapters/list']); assert.equal(s.grid.root.data.length, 2); assert.deepEqual(s.floatingGroups, []); assert.equal((s.grid.root.data[0].data as { activeView: string }).activeView, 'media')
})

test('the examples pass their own check, and the prompt for AIs is the same everywhere', async () => {
  for (const f of ['README.md', 'docs/PLUGINS.md']) assert.ok((await readFile(path.join(ROOT, f), 'utf8')).includes(AI_PROMPT.trimEnd()), f)
  const npm = (...a: string[]) => promisify(execFile)(process.execPath, [path.join(ROOT, 'scripts/plugin.ts'), ...a])
  await Promise.all((await readdir(path.join(ROOT, 'examples/plugins'))).filter(n => !n.startsWith('.')).map(n => npm('check', path.join(ROOT, 'examples/plugins', n))))
  const made = path.join(dir, 'Fresh One'); await npm('create', made); assert.match((await npm('check', made)).stdout, /looks good/)
  await npm('pack', made); const packed = await readFile(path.join(dir, 'fresh-one-1.0.0.cuelight-plugin')); assert.equal(pluginIn(untar(packed)).manifest.id, 'fresh-one')
  await writeFile(path.join(made, 'visuals.js'), 'let n = 0; export const layers = { badge: { draw(ctx, f) { ctx.fillRect(0, 0, ++n * 10, 50) } } }')
  await assert.rejects(npm('check', made), (e: { stdout: string }) => /looks different/.test(e.stdout))
})

test('an update leaves a plugin that is off turned off', async () => {
  const v = (version: string) => [entry('plugin.json', base('resting', { version, script: 's.js' })), entry('s.js', '')]
  await install('resting', v('1.0.0')); await post('/api/plugins/turn', { id: 'resting', on: false }); shelf.set('resting', v('1.1.0'))
  assert.deepEqual((await post('/api/plugins/update', { id: 'resting' })).data, { done: '1.1.0' }); const p = await one('resting'); assert.deepEqual([p.on, p.manifest.version], [false, '1.1.0'])
})

test('background code that never starts or breaks at the start gives an answer', async () => {
  const add = (id: string, code: string) => install(id, [entry('plugin.json', base(id, { background: 'b.js', commands: [{ id: 'x', name: 'X' }] })), entry('b.js', code)]), run = (id: string) => post('/api/plugins/run', { id, kind: 'commands', name: 'x', input: {} })
  await add('stuck', 'await new Promise(ok => setTimeout(ok, 1e8)); export const commands = { x: () => 1 }')
  const waiting = run('stuck'); await new Promise(r => setTimeout(r, 700)); await post('/api/plugins/turn', { id: 'stuck', on: false })
  assert.match((await Promise.race([waiting, new Promise<never>((_, no) => setTimeout(() => no(new Error('it kept waiting')), 5000))])).data.error, /was stopped/)
  await add('breaks', 'export const start = () => { throw new Error("no printer") }; export const commands = { x: () => new Promise(() => {}) }')
  assert.ok((await run('breaks')).data.error); await new Promise(r => setTimeout(r, 400)); assert.match((await one('breaks')).problem, /no printer/)
})

test('a plugin added again from another folder follows that folder', async () => {
  const at = (n: string) => path.join(dir, n), save = (n: string, version: string) => writeFile(path.join(at(n), 'plugin.json'), JSON.stringify(base('moved', { version })))
  for (const n of ['place one', 'place two']) { await mkdir(at(n)); await save(n, '1.0.0'); const s = await post('/api/plugins/stage', { folder: at(n) }); await post('/api/plugins/accept', { token: s.data.token }) }
  await new Promise(r => setTimeout(r, 300)); await save('place two', '3.0.0')
  for (let i = 0; i < 50 && (await one('moved')).manifest.version !== '3.0.0'; i++) await new Promise(r => setTimeout(r, 100)); assert.equal((await one('moved')).manifest.version, '3.0.0')
})
