// Motion recording, screen recordings and connecting other apps.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { applyEdits, newProject } from '../shared/edits.ts'
import { alongPath, cameraAt, poseAt } from '../shared/motion.ts'
import { boundsAt } from '../shared/render.ts'
import { followClicks, onPicture, performed, pointer, thin, within, type Sample } from '../shared/record.ts'

const base = () => applyEdits(newProject('t'), [{ op: 'add_layer', layer: { id: 'a', type: 'shape', start: 2, duration: 10, x: 400, y: 400, w: 200, h: 100 } }])
const path_ = (t: number): [number, number] => [400 + 300 * Math.sin(t * 2), 400 + 200 * (1 - Math.cos(t * 3))]

test('a performed movement plays back where the hand was', () => {
  const p = base(), s: Sample[] = Array.from({ length: 241 }, (_, i) => [3 + i / 60, ...path_(i / 60)])
  const q = applyEdits(p, performed(p.layers[0], 'move', s)), l = q.layers[0]
  assert.ok(l.animations.length < 200, `${l.animations.length} steps`)
  for (let t = 0; t <= 4; t += 0.05) { const o = poseAt(q, l, 3 + t), [x, y] = path_(t); assert.ok(Math.hypot(o.x - x, o.y - y) < 9, `${t}: ${Math.hypot(o.x - x, o.y - y)}`) }
  assert.deepEqual([poseAt(q, l, 2.5).x, poseAt(q, l, 2.5).y], [400, 400])
  // Doing it again replaces the first take instead of fighting with it.
  const again = applyEdits(q, performed(l, 'move', [[3, 400, 400], [4, 500, 400], [5, 600, 400], [7, 700, 400]]))
  assert.ok(Math.abs(poseAt(again, again.layers[0], 4).x - 500) < 1); assert.equal(poseAt(again, again.layers[0], 9).y, 400)
})
test('growing and turning are recorded on their own, beside a movement', () => {
  const p = base(), q = applyEdits(p, performed(p.layers[0], 'size', [[3, 1], [4, 2], [5, 1.5]])), r = applyEdits(q, performed(q.layers[0], 'spin', [[3, 0], [4, 90], [5, 180]]))
  const o = poseAt(r, r.layers[0], 4.5); assert.ok(Math.abs(o.scaleX - 1.75) < 0.05); assert.ok(Math.abs(o.rotation - 135) < 3)
})
test('thinning keeps to its limit however long the recording', () => {
  const s: Sample[] = Array.from({ length: 20000 }, (_, i) => [i / 60, Math.sin(i / 7) * 500, Math.cos(i / 5) * 500])
  const k = thin(s, 1, 480); assert.ok(k.length <= 480); assert.equal(k[0], s[0]); assert.equal(k.at(-1), s.at(-1))
})
// One second of travel, a rest, a click, a drag, and a pause in the recording.
const mouse: [number, number, number, number][] = []
for (let i = 0; i <= 60; i++) mouse.push([1000 + i * 16, 100 + i * 5, 200 + i * 2, 0])
mouse.push([2600, 400, 320, 1], [2700, 400, 320, 0]); for (let i = 0; i <= 30; i++) mouse.push([5000 + i * 16, 400 + i * 4, 320, i > 3 && i < 28 ? 1 : 0])
const log = { mouse, areas: [{ t: 0, x: 0, y: 0, w: 800, h: 600 }] }, box = { x: 960, y: 540, w: 1600, h: 1200 }
const when = (t: number) => t < 1000 ? null : t <= 3000 ? (t - 1000) / 1000 : t < 5000 ? null : (t - 3000) / 1000
test('a recorded pointer lands on the same spot of the picture, with every click', () => {
  const s = onPicture(log, box, when); assert.ok(s.every(p => p[0] <= 2 || p[0] >= 2)); assert.deepEqual(s[0].slice(1), [360, 340, 0])
  for (const style of ['clean', 'exact'] as const) {
    const m = pointer(s, style), clicks = m.moves.filter(x => x.action === 'click')
    assert.equal(clicks.length, 2, style); assert.deepEqual([clicks[0].x, clicks[0].y], [960, 580]); assert.ok(Math.abs(clicks[0].at + clicks[0].duration - 1.6) < 0.03)
    const p = applyEdits(newProject('t'), [{ op: 'add_layer', layer: { id: 'v', type: 'shape', ...box, duration: 4 } }, { op: 'add_layer', layer: { id: 'm', type: 'cursor', duration: 4, x: m.start[0], y: m.start[1], moves: m.moves, over: { id: 'v', ...box } } }])
    const tip = (q: typeof p) => { const b = boundsAt(createCanvas(10, 10).getContext('2d') as unknown as CanvasRenderingContext2D, { picture: () => null } as never, q, q.layers[1], 1.6); return [b.x - b.w / 2, b.y - b.h / 2] }
    assert.ok(Math.hypot(tip(p)[0] - 960, tip(p)[1] - 580) < 3, `${style} ${tip(p)}`)
    // Shrinking the recording to half and moving it takes the pointer along.
    const small = tip(applyEdits(p, [{ op: 'update_layer', id: 'v', patch: { x: 500, y: 300, w: 800, h: 600 } }])); assert.ok(Math.hypot(small[0] - 500, small[1] - 320) < 3, `${small}`)
  }
})
test('a mouse that never moves is still on the recording', () => {
  const still = onPicture({ mouse: [[500, 400, 300, 0]], areas: log.areas }, box, when)
  assert.deepEqual(still, [[0, 960, 540, 0]]); assert.deepEqual(pointer(still, 'clean').start, [960, 540])
  assert.deepEqual(onPicture({ mouse: [[500, 400, 300, 0], [1500, 800, 600, 0]], areas: log.areas }, box, when).map(s => s[0]), [0, 0.5])
})
test('a smoothed pointer is fluid, rests without trembling and still lands on its clicks', () => {
  // Quick travel between places, with a tremble, whole-pixel positions and a click at each.
  const s: Sample[] = [], places = [[200, 200], [900, 300], [700, 800], [300, 600]]; let t = 0
  for (let i = 1; i < places.length; i++) {
    const [a, b] = [places[i - 1], places[i]]
    for (let k = 0; k <= 50; k++, t += 0.0125) { const q = k / 50, e = q * q * (3 - 2 * q); s.push([t, ...[0, 1].map(c => Math.round(a[c] + (b[c] - a[c]) * e + 3 * Math.sin(k * 2.4 + c))), 0]) }
    s.push([t += 0.3, ...b, 1], [t += 0.1, ...b, 0]); t += 0.4
  }
  const rough = (at: (t: number) => number[]) => { let n = 0; for (let u = 0.1; u < t - 0.1; u += 1 / 60) { const [p, q, r] = [at(u - 1 / 60), at(u), at(u + 1 / 60)]; n += Math.hypot(p[0] - 2 * q[0] + r[0], p[1] - 2 * q[1] + r[1]) } return n }
  const raw = (u: number) => { let i = 0; while (i < s.length - 1 && s[i + 1][0] <= u) i++; return s[i].slice(1, 3) }
  const m = pointer(s, 'clean'), legs = m.moves.map(v => ({ ...v, click: false, even: v.straight })), last = legs.at(-1)!
  const at = (u: number) => { const c = alongPath({ x: m.start[0], y: m.start[1] }, legs, u) ?? last; return [c.x, c.y] }
  assert.ok(rough(at) < rough(raw) / 5, `${rough(at)} against ${rough(raw)}`)
  for (const p of s.filter(p => p[3])) assert.ok(Math.hypot(at(p[0])[0] - p[1], at(p[0])[1] - p[2]) < 3)
  assert.equal(m.moves.filter(v => v.action === 'click').length, 3); assert.ok(m.moves.every(v => v.duration > 0))
})
test('a straight move on its own keeps an even speed', () => {
  const leg = { at: 1, duration: 2, x: 100, y: 0, click: false, straight: true, even: true }
  assert.equal(alongPath({ x: 0, y: 0 }, [leg], 2), null)
  const joined = [leg, { ...leg, at: 3, x: 200 }]; assert.deepEqual(alongPath({ x: 0, y: 0 }, joined, 2), { x: 50, y: 0 })
})
test('the camera leans in for clicks and stays on the stage', () => {
  const p = newProject('t'), q = applyEdits(p, followClicks(p, [[2, 100, 100], [3, 140, 120], [12, 1800, 900]], 1)); assert.deepEqual(q.camera.map(c => c.zoom), [1.6, 1, 1.6, 1])
  const c = cameraAt(q, 4); assert.ok(c.x >= 600 && c.y >= 337); assert.deepEqual(within(p, 0, 0, 2), { x: 480, y: 270, zoom: 2 })
})
test('other apps are connected without losing their own settings', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'cuelight apps ')); process.env.CUELIGHT_APPS_HOME = home
  const { connectApp, listApps } = await import('../server/connect.ts'), entry = { command: '/x/node', args: ['mcp.ts'] }, file = path.join(home, '.cursor', 'mcp.json')
  await mkdir(path.dirname(file)); await writeFile(file, '{"mcpServers":{"mine":{"command":"a"}},"other":1}')
  let a = (await listApps(entry)).find(a => a.id === 'cursor')!; assert.deepEqual([a.found, a.added], [true, false])
  await connectApp('cursor', entry); a = (await listApps(entry)).find(a => a.id === 'cursor')!; assert.equal(a.added, true)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { mcpServers: { mine: { command: 'a' }, cuelight: entry }, other: 1 })
  await connectApp('cursor', null); assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { mcpServers: { mine: { command: 'a' } }, other: 1 })
  await writeFile(file, '{ // a comment\n}'); assert.equal((await connectApp('cursor', entry)).failed.length, 1); assert.equal(await readFile(file, 'utf8'), '{ // a comment\n}')
  await connectApp('vscode', entry); const code = (await listApps(entry)).find(a => a.id === 'vscode')!; assert.equal(JSON.parse(await readFile(code.file, 'utf8')).servers.cuelight.type, 'stdio')
  await rm(home, { recursive: true, force: true })
})
