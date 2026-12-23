// 2K and 4K videos, full-quality footage, and projects from older versions.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { applyEdits, newProject, parseProject } from '../shared/edits.ts'
import { FORMAT } from '../shared/schema.ts'
import { older, fits, probe, run } from '../server/ffmpeg.ts'
import { ROOT } from '../server/paths.ts'

const PORT = 4900 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`
let dir = '', server: ChildProcess
const post = async (p: string, body: object = {}) => { const r = await fetch(BASE + p, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, data: await r.json() } }
const state = async () => (await fetch(`${BASE}/api/state`)).json()
const take = async (name: string, args: string[]) => { const file = path.join(dir, name), r = await run(['-v', 'error', '-y', ...args, file]); assert.equal(r.code, 0, r.stderr); const a = await post('/api/assets/path', { path: file }); assert.equal(a.status, 200, a.data.error); return a.data }
const edits = async (...list: object[]) => { const r = await post('/api/edit', { label: 'x', edits: list }); assert.equal(r.status, 200, r.data.error) }
async function exported(o: object = {}) {
  const r = await post('/api/export', { encoder: 'libx264', ...o }); assert.equal(r.status, 200, r.data.error)
  for (;;) { const { exporting: x } = await state(); if (x.status !== 'running') { assert.equal(x.status, 'done', x.error); return x.file as string } await new Promise(r => setTimeout(r, 100)) }
}
const gray = async (file: string, t: number, crop: string) => [...(await run(['-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=${crop},format=gray`, '-f', 'rawvideo', '-'])).stdout]
const plain = { type: 'video', look: 'plain', radius: 0, trim: 0 }
/** Projects as version 0.2.2 saved them. */
const old = (id: string, settings: object) => { const { quality: _, ...s } = newProject(id, id).settings; return { ...newProject(id, id), version: 1, settings: { ...s, ...settings } } }

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight quality '))
  for (const p of [old('old-one', {}), old('old-4k', { width: 3840, height: 2160 }), { ...old('from-the-future', {}), version: FORMAT + 1 }]) { await mkdir(path.join(dir, 'projects', p.id), { recursive: true }); await writeFile(path.join(dir, 'projects', p.id, 'project.json'), JSON.stringify(p)) }
  server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { env: { ...process.env, CUELIGHT_PORT: String(PORT), CUELIGHT_PROJECTS: path.join(dir, 'projects'), CUELIGHT_EXPORTS: path.join(dir, 'exports'), CUELIGHT_SETTINGS: path.join(dir, 'settings.json') }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise<void>((ok, no) => { server.stdout!.on('data', d => String(d).includes('running') && ok()); server.on('exit', () => no(new Error('server stopped'))) })
})
after(async () => { server.removeAllListeners('exit'); const gone = new Promise(r => server.on('exit', r)); server.kill(); await gone; await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

test('projects from older versions open at the size they always had, with the old file kept', async () => {
  const file = (id: string, name = 'project.json') => path.join(dir, 'projects', id, name)
  for (const [id, quality] of [['old-one', 1080], ['old-4k', 2160]] as const) {
    assert.equal((await post('/api/projects/open', { id })).status, 200)
    const s = (await state()).project.settings; assert.equal(s.quality, quality)
    await edits({ op: 'set_project', patch: { seed: 5 } }); await post('/api/projects/open', { id: 'old-one' })
    assert.equal(JSON.parse(await readFile(file(id), 'utf8')).version, FORMAT); const kept = JSON.parse(await readFile(file(id, 'project.v1.json'), 'utf8')); assert.equal(kept.version, 1); assert.equal(kept.settings.seed, 1)
  }
  const r = await post('/api/projects/open', { id: 'from-the-future' }); assert.notEqual(r.status, 200); assert.match(r.data.error, /newer version/)
  assert.equal(JSON.parse(await readFile(file('from-the-future'), 'utf8')).version, FORMAT + 1)
})
test('quality follows the canvas only when its short side changes', () => {
  const p = applyEdits(newProject('t'), [{ op: 'set_project', patch: { quality: 2160 } }])
  assert.equal(applyEdits(p, [{ op: 'set_project', patch: { width: 1080, height: 1920 } }]).settings.quality, 2160)
  assert.equal(applyEdits(newProject('t'), [{ op: 'set_project', patch: { width: 3840, height: 2160 } }]).settings.quality, 2160)
  assert.equal(applyEdits(newProject('t'), [{ op: 'set_project', patch: { width: 1080, height: 1080, quality: 1440 } }]).settings.quality, 1440)
  assert.deepEqual(parseProject(p), p)
  const card = { id: 'h264_nvenc', label: '', args: [] }; assert.ok(fits(card, 3840, 2160)); assert.ok(!fits(card, 5120, 2160)); assert.ok(fits({ ...card, id: 'libx264' }, 5120, 2160))
})
test('a 4K clip keeps every pixel in a 4K video, and a 1080p one reads the small copy', async () => {
  await post('/api/projects/create', { name: 'Four' })
  // Lines one pixel wide, which disappear into even gray at any smaller size.
  const a = await take('lines.mp4', ['-f', 'lavfi', '-i', 'color=black:s=3840x2160:r=10:d=0.5,format=gray,geq=lum=mod(X\\,2)*255', '-c:v', 'libx264', '-qp', '1', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'])
  assert.deepEqual([a.width, a.height, a.original.width, a.original.height], [1920, 1080, 3840, 2160])
  await edits({ op: 'set_project', patch: { duration: 0.3, fps: 24, quality: 2160 } }, { op: 'add_layer', layer: { ...plain, id: 'v', assetId: a.id, w: 1920, h: 1080, duration: 0.3 } })
  const spread = async (f: string) => { const g = await gray(f, 0.1, '64:2:1000:900'); return Math.max(...g) - Math.min(...g) }
  const four = await exported(), info = await probe(four); assert.deepEqual([info.width, info.height], [3840, 2160]); assert.ok(await spread(four) > 180, `${await spread(four)}`)
  const small = await exported({ quality: 1080 }), s = await probe(small); assert.deepEqual([s.width, s.height], [1920, 1080]); assert.ok(await spread(small) < 60)
  // Borrowing the clip for another project brings the original with it, and deleting it removes both.
  const from = (await state()).project.id; await post('/api/projects/create', { name: 'Five' })
  const r = await post('/api/assets/from-project', { id: from, assets: [a.id] }); assert.equal(r.status, 200, r.data.error)
  const id = (await state()).project.id, files = async () => readdir(path.join(dir, 'projects', id, 'assets')), b = (await state()).project.assets[0]
  assert.ok((await files()).includes(b.original.file)); await edits({ op: 'remove_asset', id: b.id }); await post('/api/projects/open', { id: from }); assert.deepEqual(await files(), [])
})
test('2K works for upright videos too, and text is drawn sharp instead of stretched', async () => {
  await post('/api/projects/create', { name: 'Tall' })
  await edits({ op: 'set_project', patch: { width: 1080, height: 1920, quality: 1440, duration: 0.2, fps: 24, background: { colors: ['#000000'] } } }, { op: 'add_layer', layer: { type: 'shape', shape: 'rect', fill: '#ffffff', x: 540.25, y: 960, w: 401.5, h: 400, radius: 0, duration: 1 } })
  const f = await exported(), i = await probe(f); assert.deepEqual([i.width, i.height], [1440, 2560])
  const edge = await gray(f, 0, '40:2:432:1280'), soft = edge.slice(0, 40).filter(v => v > 30 && v < 215).length; assert.ok(soft <= 3, `${soft} blurred pixels`)
})
test('HDR footage comes out with ordinary brightness and color', async () => {
  await post('/api/projects/create', { name: 'HDR' })
  // Ordinary white, stored the way an iPhone stores it: three quarters of the way up its much larger range.
  const a = await take('phone.mov', ['-f', 'lavfi', '-i', 'color=0xC0C0C0:s=3840x2160:r=10:d=0.4', '-vf', 'format=yuv420p10le', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-tag:v', 'hvc1'])
  assert.ok(a.original.hdr)
  await edits({ op: 'set_project', patch: { duration: 0.2, fps: 24 } }, { op: 'add_layer', layer: { ...plain, id: 'v', assetId: a.id, w: 1920, h: 1080, duration: 1 } })
  const [copy, full] = [await exported({ quality: 1080 }), await exported({ quality: 2160 })], at = async (f: string) => (await gray(f, 0, '2:2:900:500'))[0], [x, y] = [await at(copy), await at(full)]
  assert.ok(x > 205, `${x}`); assert.ok(Math.abs(x - y) < 5, `the copy is ${x} and the original ${y}`)
})
test('unevenly filmed footage stays in time at full quality', async () => {
  await post('/api/projects/create', { name: 'Uneven' })
  // Black for a second, then white, with most frames missing at random.
  const a = await take('uneven.mp4', ['-f', 'lavfi', '-i', "color=black:s=2560x1440:r=30:d=2,geq=lum='if(gte(T,1),235,16)':cb=128:cr=128,select='not(mod(n*7,5))+eq(n,30)'", '-fps_mode', 'vfr', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30'])
  await edits({ op: 'set_project', patch: { duration: 1, fps: 30 } }, { op: 'add_layer', layer: { ...plain, id: 'v', assetId: a.id, w: 1920, h: 1080, duration: 1, trim: 0.42 } })
  for (const quality of [1080, 1440]) { const f = await exported({ quality }), at = async (t: number) => (await gray(f, t, '2:2:900:500'))[0]; assert.ok(await at(0.5) < 60, `${quality} turned white early`); assert.ok(await at(0.64) > 180, `${quality} turned white late`) }
})

test('footage that does not say how its colors are stored looks the same from the copy and the original', async () => {
  await post('/api/projects/create', { name: 'Untagged' })
  const a = await take('green.mp4', ['-f', 'lavfi', '-i', 'color=0x00d700:s=3840x2160:r=10:d=0.4', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=unknown:color_primaries=unknown:color_trc=unknown', '-c:v', 'libx264', '-qp', '4', '-preset', 'ultrafast'])
  await edits({ op: 'set_project', patch: { duration: 0.2, fps: 24 } }, { op: 'add_layer', layer: { ...plain, id: 'v', assetId: a.id, w: 1920, h: 1080, duration: 1 } })
  for (const quality of [1080, 2160]) {
    const [r, g, b] = (await run(['-i', await exported({ quality }), '-frames:v', '1', '-vf', 'crop=2:2:900:500,scale=in_color_matrix=bt709', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])).stdout
    assert.ok(r < 8 && b < 8 && Math.abs(g - 0xd7) < 6, `${quality}: ${r}, ${g}, ${b}`)
  }
})

test('footage that says its colors are stored the older way is recognized', () => {
  for (const [about, expected] of [['yuv420p(tv, smpte170m, progressive)', true], ['yuv420p(tv, bt470bg/bt709/bt709, progressive)', true], ['yuv420p(smpte170m)', true], ['yuv420p(tv, bt709/smpte170m/smpte170m)', false], ['yuv420p(progressive)', false], ['yuv420p(tv, bt709)', false], ['yuv420p10le(tv, smpte170m)', false], ['yuvj420p(pc, bt470bg/bt709/bt709)', false]] as const)
    assert.equal(older(`Stream #0:0: Video: h264 (High), ${about}, 1920x1080, 60 fps`), expected, about)
})
