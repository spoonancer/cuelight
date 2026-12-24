import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { newProject } from '../shared/edits.ts'
import { FORMAT } from '../shared/schema.ts'
import { run } from '../server/ffmpeg.ts'
import { ROOT } from '../server/paths.ts'
import { freePort } from './port.ts'

const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`
let dir: string, server: ChildProcess
const post = async (p: string, b: object) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, data: await r.json() } }
const state = async () => (await fetch(`${BASE}/api/state`)).json(), list = async () => (await fetch(`${BASE}/api/projects`)).json() as Promise<{ id: string; name: string; folder: string }[]>
const at = (...p: string[]) => path.join(dir, 'p', ...p), folders = async () => (await readdir(at())).sort()
const name = (n: string) => post('/api/edit', { label: 'Rename', edits: [{ op: 'set_project', patch: { name: n } }] })
async function until(ok: () => Promise<boolean>, what: string) { for (let i = 0; i < 100; i++) { if (await ok()) return; await new Promise(r => setTimeout(r, 40)) } assert.fail(`${what}: ${await folders()}`) }
const there = (f: string) => until(async () => (await folders()).includes(f), `waiting for "${f}"`)
async function start() {
  server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { env: { ...process.env, CUELIGHT_PORT: String(PORT), CUELIGHT_PROJECTS: at(), CUELIGHT_EXPORTS: path.join(dir, 'e'), CUELIGHT_SETTINGS: path.join(dir, 's.json') }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise<void>((ok, no) => { server.stdout!.on('data', d => String(d).includes('running') && ok()); server.on('exit', () => no(new Error('server stopped'))) })
}
const stop = async () => { server.removeAllListeners('exit'); const gone = new Promise(r => server.on('exit', r)); server.kill(); await gone }
const put = async (folder: string, p: object) => { await mkdir(at(folder, 'assets'), { recursive: true }); await writeFile(at(folder, 'project.json'), JSON.stringify(p)) }

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight folders '))
  await put('untitled-3f5cca', newProject('untitled-3f5cca', 'Untitled')); await put('untitled-8d86c2', newProject('untitled-8d86c2', 'Untitled')); await put('trip-aaaaaa', newProject('trip-aaaaaa', 'Trip: día 1/2'))
  await put('from-later', { ...newProject('from-later', 'Later'), version: FORMAT + 1 }); await mkdir(at('My own things')); await writeFile(at('My own things', 'a.txt'), 'keep')
  await start()
})
after(async () => { await stop(); await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

test('folders from older versions get the name of their project, and nothing else is touched', async () => {
  assert.deepEqual(await folders(), ['My own things', 'Trip día 12', 'Untitled', 'Untitled 2', 'from-later'].sort())
  assert.equal(await readFile(at('My own things', 'a.txt'), 'utf8'), 'keep'); assert.deepEqual((await list()).map(p => p.id).sort(), ['from-later', 'trip-aaaaaa', 'untitled-3f5cca', 'untitled-8d86c2'])
})
test('renaming the open project renames its folder at once, and undo does too', async () => {
  await post('/api/projects/open', { id: 'trip-aaaaaa' }); await name('Summer Trip'); await there('Summer Trip'); assert.ok(!(await folders()).includes('Trip día 12'))
  assert.equal((await state()).project.id, 'trip-aaaaaa'); await post('/api/undo', {}); await there('Trip día 12')
  await name('summer trip'); await there('summer trip'); await name('Summer Trip'); await there('Summer Trip'); assert.ok(!(await folders()).includes('summer trip'))
  await name('My own things'); await there('My own things 2'); assert.deepEqual(await readdir(at('My own things')), ['a.txt'])
  await name('CON'); await there('Untitled 3'); await name('..'); await name('Part 2'); await there('Part 2'); await name('Part'); await there('Part')
  await Promise.all(Array.from({ length: 25 }, (_, i) => name(`Quick ${i}`))); await there((await state()).project.settings.name); await name('Trip'); await there('Trip'); assert.equal((await folders()).length, 5)
  // The folder may get its name a moment before the last save lands in it. The save must still land, and in that folder.
  let saved = ''; for (let i = 0; i < 60 && saved !== 'Trip'; i++) { saved = JSON.parse(await readFile(at('Trip', 'project.json'), 'utf8')).settings.name; if (saved !== 'Trip') await new Promise(r => setTimeout(r, 50)) }
  assert.equal(saved, 'Trip')
})
test('renaming from the projects window, new projects, copies and deleting use the name', async () => {
  await post('/api/projects/rename', { id: 'untitled-8d86c2', name: 'Birthday' }); assert.ok((await folders()).includes('Birthday'))
  await post('/api/projects/create', { name: 'Birthday' }); assert.ok((await folders()).includes('Birthday 2')); const id = (await state()).project.id
  await post('/api/projects/duplicate', { id: 'untitled-8d86c2' }); assert.ok((await folders()).includes('Birthday copy'))
  assert.equal((await post('/api/projects/delete', { id })).status, 200); assert.ok(!(await folders()).includes('Birthday 2')); assert.ok((await readdir(at('Deleted projects'))).some(f => f.startsWith('Birthday 2 ')))
})
test('a folder waits for an import and an export, and its files keep working', async () => {
  await post('/api/projects/open', { id: 'trip-aaaaaa' })
  const src = path.join(dir, 'big.mp4'); await run(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=2560x1440:r=30:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src])
  let done = false; const job = post('/api/assets/path', { path: src }).then(r => { done = true; return r })
  await new Promise(r => setTimeout(r, 250)); await name('During import'); await new Promise(r => setTimeout(r, 100))
  assert.ok(!done, 'the import was too quick to test'); assert.ok((await folders()).includes('Trip'))
  const { status, data: a } = await job; assert.equal(status, 200, a.error); await there('During import'); assert.ok(!(await folders()).includes('Trip'))
  assert.ok((await readdir(at('During import', 'assets'))).includes(a.file)); assert.equal((await fetch(`${BASE}/media/${a.file}`)).status, 200); assert.equal((await fetch(`${BASE}/sound/${a.id}`)).status, 200)
  await name('Again'); await there('Again'); assert.equal((await fetch(`${BASE}/sound/${a.id}`)).status, 200)
  await post('/api/edit', { label: 'x', edits: [{ op: 'set_project', patch: { duration: 4 } }, { op: 'add_layer', layer: { type: 'video', assetId: a.id, start: 0, duration: 4, w: 1920, h: 1080 } }] })
  assert.equal((await post('/api/export', {})).status, 200); await name('During export'); await new Promise(r => setTimeout(r, 150)); assert.equal((await state()).exporting.status, 'running'); assert.ok((await folders()).includes('Again'))
  let x; do { await new Promise(r => setTimeout(r, 100)); x = (await state()).exporting } while (x.status === 'running')
  assert.equal(x.status, 'done', x.error); await there('During export')
})
test('folders renamed or copied by hand are found again, and each copy is a project of its own', async () => {
  await post('/api/projects/open', { id: 'untitled-3f5cca' }); await rename(at('Birthday'), at('Party')); assert.equal((await post('/api/projects/open', { id: 'untitled-8d86c2' })).status, 200)
  await post('/api/projects/open', { id: 'untitled-3f5cca' }); const own = (await list()).find(p => p.id === 'untitled-3f5cca')!.folder; await cp(at(own), at('Untitled by hand'), { recursive: true })
  const all = await list(), copy = all.find(p => p.folder === 'Untitled by hand')!; assert.equal(new Set(all.map(p => p.id)).size, all.length); assert.equal(all.find(p => p.folder === own)!.id, 'untitled-3f5cca')
  await post('/api/projects/open', { id: copy.id }); await name('The copy'); await there('The copy')
  await stop(); await start(); assert.equal((await state()).project.settings.name, 'The copy'); assert.equal((await list()).find(p => p.folder === 'The copy')!.id, copy.id); assert.ok((await folders()).includes('Birthday'))
})
test('the settings of another app are kept as they were before Cuelight was first added', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'cuelight apps ')); process.env.CUELIGHT_APPS_HOME = home
  const { connectApp } = await import('../server/connect.ts'), file = path.join(home, '.cursor/mcp.json'), first = JSON.stringify({ mcpServers: { mine: { command: 'x' } } }); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, first)
  await connectApp('cursor', { command: 'node', args: ['1'] }); await connectApp('cursor', { command: 'node', args: ['2'] })
  assert.equal(await readFile(`${file}.before-cuelight`, 'utf8'), first); assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).mcpServers, { mine: { command: 'x' }, cuelight: { command: 'node', args: ['2'] } })
  await rm(home, { recursive: true, force: true })
})
