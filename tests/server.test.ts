// Runs the real server, Claude connection and exporter against a temporary folder.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { probe, run } from '../server/ffmpeg.ts'
import { ROOT } from '../server/paths.ts'
import { freePort } from './port.ts'

const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`
let dir = '', server: ChildProcess, claude: Client
const post = async (p: string, body: object = {}, headers = {}) => { const r = await fetch(BASE + p, { method: 'POST', body: JSON.stringify(body), headers }); return { status: r.status, data: await r.json() } }
const state = async () => (await fetch(`${BASE}/api/state`)).json()
const start = async () => {
  server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { env: { ...process.env, CUELIGHT_PORT: String(PORT), CUELIGHT_PROJECTS: path.join(dir, 'my projects'), CUELIGHT_EXPORTS: path.join(dir, 'my exports') }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise<void>((ok, no) => { server.stdout!.on('data', d => String(d).includes('running') && ok()); server.on('exit', () => no(new Error('server stopped'))) })
}
const stop = () => new Promise<void>(r => { server.removeAllListeners('exit'); server.on('exit', () => r()); server.kill() })
async function exported(o: object) {
  assert.equal((await post('/api/export', o)).status, 200)
  for (;;) { const { exporting: x } = await state(); if (x.status !== 'running') { assert.equal(x.status, 'done', x.error); return x.file as string } await new Promise(r => setTimeout(r, 100)) }
}
const pixel = async (file: string, t: number, x: number, y: number, fmt = 'rgb24') => [...(await run(['-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y},format=${fmt}`, '-f', 'rawvideo', '-'])).stdout.subarray(0, fmt === 'rgba' ? 4 : 3)]

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight test '))
  await start()
  claude = new Client({ name: 'test', version: '1' })
  await claude.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'server/mcp.ts')], env: { ...process.env as Record<string, string>, CUELIGHT_PORT: String(PORT) } }))
})
after(async () => { await claude?.close(); await stop(); await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

test('other websites cannot reach the editor', async () => {
  assert.equal((await post('/api/undo', {}, { Origin: 'https://example.com' })).status, 403)
  assert.equal((await fetch(`${BASE}/..%2f..%2fpackage.json`)).status, 404)
})

test('Claude edits, sees a frame, gets clear errors, and undo restores', async () => {
  const use = async (name: string, args = {}) => await claude.callTool({ name, arguments: args }) as { isError?: boolean; content: { type: string; text: string; data: string }[] }
  assert.match((await use('get_guide')).content[0].text, /LAYER type "terminal"/)
  await use('edit_project', { label: 'Add title', edits: [{ op: 'add_layer', layer: { id: 'title', type: 'text', text: 'Hello' } }] })
  const f = await use('render_frames', { times: [1] })
  assert.match(f.content[0].text, /title/); assert.ok(f.content[1].data.length > 5000)
  const bad = await use('edit_project', { label: 'x', edits: [{ op: 'add_layer', layer: { type: 'text', colour: 'red' } }] })
  assert.ok(bad.isError); assert.match(bad.content[0].text, /colour/)
  assert.equal((await state()).project.layers.length, 1)
  await use('undo'); assert.equal((await state()).project.layers.length, 0)
})

test('video windows stay in step with their sound, at the right moment', async () => {
  // Red for one second, then green with a tone that starts at the same instant.
  const src = path.join(dir, 'clip é.mov')
  await run(['-y', '-f', 'lavfi', '-i', 'color=red:s=640x360:r=30:d=1', '-f', 'lavfi', '-i', 'color=lime:s=640x360:r=30:d=1', '-f', 'lavfi', '-i', "aevalsrc='if(gte(t,1),0.5*sin(5529*t),0)':d=2:s=48000", '-filter_complex', '[0][1]concat=n=2[v]', '-map', '[v]', '-map', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src])
  const { data: a } = await post('/api/assets/path', { path: src })
  assert.equal(a.kind, 'video'); assert.ok(a.hasAudio)
  const r = await post('/api/edit', { label: 'clip', edits: [{ op: 'set_project', patch: { duration: 4, width: 640, height: 360, fps: 30 } }, { op: 'add_layer', layer: { id: 'v', type: 'video', look: 'plain', radius: 0, assetId: a.id, start: 1, duration: 2, w: 400, h: 224 } }] })
  assert.equal(r.status, 200, r.data.error)
  const file = await exported({ from: 0.5, to: 3.5 }) // the change now happens 1.5s in
  assert.ok(Math.abs((await probe(file)).duration! - 3) < 0.06)
  const [before, after] = await Promise.all([pixel(file, 1.42, 320, 180), pixel(file, 1.54, 320, 180)])
  assert.ok(before[0] > 200 && before[1] < 60, `red before: ${before}`); assert.ok(after[1] > 200 && after[0] < 60, `green after: ${after}`)
  const { stdout } = await run(['-i', file, '-ac', '1', '-ar', '48000', '-f', 's16le', '-'])
  let at = 0; while (at < stdout.length / 2 && Math.abs(stdout.readInt16LE(at * 2)) < 1500) at++
  assert.ok(Math.abs(at / 48000 - 1.5) < 0.05, `tone starts at ${at / 48000}`)
})

test('starting after a video has run out shows its last frame, however slow the video is', async () => {
  const src = path.join(dir, 'slow.mp4'), was = (await state()).project
  await run(['-y', '-f', 'lavfi', '-i', 'color=lime:s=320x180:r=2:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', src])
  const { data: a } = await post('/api/assets/path', { path: src })
  await post('/api/edit', { label: 'slow', edits: [{ op: 'add_layer', layer: { id: 'slow', type: 'video', look: 'plain', radius: 0, assetId: a.id, start: 0, duration: 4, w: 400, h: 224 } }] })
  const p = await pixel(await exported({ from: 3, to: 3.3 }), 0.1, 320, 180); assert.ok(p[1] > 200 && p[0] < 60, `${p}`)
  await post('/api/undo'); assert.equal((await state()).project.layers.length, was.layers.length)
})

test('opening the project that is already open keeps the edit just made', async () => {
  const { id } = (await state()).project
  for (let i = 0; i < 5; i++) { void post('/api/edit', { label: 'x', edits: [{ op: 'set_project', patch: { duration: 5 + i } }] }); await post('/api/projects/open', { id }); assert.equal((await state()).project.settings.duration, 5 + i) }
  await post('/api/edit', { label: 'x', edits: [{ op: 'set_project', patch: { duration: 4 } }] })
})

test('ProRes export can leave the wallpaper transparent', async () => {
  const file = await exported({ from: 1.5, to: 1.8, format: 'prores', transparent: true })
  const [corner, middle] = await Promise.all([pixel(file, 0, 4, 4, 'rgba'), pixel(file, 0, 320, 180, 'rgba')])
  assert.ok(corner[3] < 5, `corner ${corner}`); assert.ok(middle[3] > 250, `middle ${middle}`)
})

test('a cancelled export leaves nothing behind and the next one runs', async () => {
  await post('/api/edit', { label: 'long', edits: [{ op: 'set_project', patch: { duration: 60 } }] })
  assert.equal((await post('/api/export', { name: 'stopped' })).status, 200)
  await post('/api/export/cancel'); assert.equal((await state()).exporting.status, 'cancelled')
  await new Promise(r => setTimeout(r, 1500))
  await assert.rejects(readFile(path.join(dir, 'my exports', 'stopped.mp4')))
  await exported({ to: 0.2 })
})

test('closing in the middle of an export leaves no half video behind', async () => {
  assert.equal((await post('/api/export', { name: 'closed' })).status, 200); const file = path.join(dir, 'my exports', 'closed.mp4')
  for (let i = 0; i < 100 && !existsSync(file); i++) await new Promise(r => setTimeout(r, 50))
  assert.ok(existsSync(file)); await stop(); assert.ok(!existsSync(file)); await start()
})

test('unreadable files are refused, and work survives a restart', async () => {
  const junk = path.join(dir, 'junk.png'); await writeFile(junk, 'not a picture')
  assert.equal((await post('/api/assets/path', { path: junk })).status, 400)
  const old = (await state()).project
  await stop(); await start()
  assert.deepEqual((await state()).project, old)
})

test('a browser voice recording imports, trims and mixes at its level', async () => {
  await post('/api/projects/create', { name: 'Voice' })
  const src = path.join(dir, 'Voiceover.webm')
  await run(['-y', '-f', 'lavfi', '-i', 'sine=f=440:d=3', '-c:a', 'libopus', src])
  const res = await fetch(`${BASE}/api/assets?name=Voiceover.webm`, { method: 'POST', body: await readFile(src) }), a = await res.json()
  assert.equal(a.kind, 'audio', a.error)
  await post('/api/edit', { label: 'a', edits: [{ op: 'set_project', patch: { duration: 2, width: 320, height: 180, fps: 30 } }, { op: 'add_audio', clip: { id: 's', assetId: a.id, start: 0, duration: 2 } }, { op: 'split_audio', id: 's', at: 1, newId: 's2' }, { op: 'update_audio', id: 's2', patch: { volume: 0 } }] })
  const pcm = (await run(['-i', await exported({}), '-ac', '1', '-ar', '48000', '-f', 's16le', '-'])).stdout
  const peak = (from: number, to: number) => { let m = 0; for (let i = from * 48000; i < to * 48000; i++) m = Math.max(m, Math.abs(pcm.readInt16LE(Math.floor(i) * 2))); return m }
  assert.ok(peak(0.2, 0.8) > 1500, `loud ${peak(0.2, 0.8)}`); assert.ok(peak(1.2, 1.8) < 60, `silent ${peak(1.2, 1.8)}`)
})
