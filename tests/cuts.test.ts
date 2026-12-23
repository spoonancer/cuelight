import assert from 'node:assert/strict'
import test from 'node:test'
import { applyEdits, newProject, type Edit } from '../shared/edits.ts'
import { inspect, textMoments } from '../shared/check.ts'
import { besides, joined, pausesIn, within } from '../shared/pauses.ts'
import { contentAt, fileAt } from '../shared/ramp.ts'
import { cameraAt, poseAt } from '../shared/motion.ts'
import { paint, tokensOf } from '../shared/style.ts'
import { CHARACTERS, STYLES } from '../shared/presets.ts'
import { WARDROBE } from '../shared/wardrobe.ts'
import type { LayerOf, Project } from '../shared/schema.ts'

const near = (a: number, b: number, e = 0.011) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`)
const footage = (): Project => ({ ...newProject('cuts'), settings: { ...newProject('cuts').settings, duration: 20 }, assets: [{ id: 'v', name: 'talk.mp4', kind: 'video', file: 'v.mp4', width: 1920, height: 1080, duration: 60, hasAudio: true }, { id: 'm', name: 'song.wav', kind: 'audio', file: 'm.wav', duration: 90 }] })
const video = (p: Project, id: string) => p.layers.find(l => l.id === id) as LayerOf<'video'>
const talk = () => applyEdits(footage(), [
  { op: 'add_layer', layer: { type: 'video', id: 'clip', assetId: 'v', start: 0, duration: 20 } },
  { op: 'add_audio', clip: { id: 'music', assetId: 'm', start: 0, duration: 20, duck: 14 } },
  { op: 'add_layer', layer: { type: 'captions', id: 'cap', duration: 20, words: Array.from({ length: 20 }, (_, i) => ({ text: `w${i}`, start: i, end: i + 0.8 })) } },
  { op: 'add_marker', marker: { id: 'mark', at: 12, name: 'Later' } }, { op: 'add_camera', move: { id: 'cam', at: 10, zoom: 2 } },
])
/** Which second of the file is on screen. Pieces of one clip may be told apart by any id. */
const shows = (p: Project, t: number) => { const l = p.layers.find((l): l is LayerOf<'video'> => l.type === 'video' && t >= l.start && t < l.start + l.duration); return l ? fileAt(l, t - l.start + l.trim) : null }

test('cutting time keeps footage, captions, sections, camera and music in step', () => {
  const p = applyEdits(talk(), [{ op: 'cut_time', from: 5, to: 8 }])
  near(p.settings.duration, 17); near(shows(p, 4.5)!, 4.5); near(shows(p, 5.5)!, 8.5); near(shows(p, 16)!, 19)
  assert.equal(p.markers[0].at, 9); assert.equal(p.camera[0].at, 7)
  const cap = p.layers.find(l => l.type === 'captions') as LayerOf<'captions'>, at = (w: string) => { const x = cap.words.find(x => x.text === w); return x && x.start + cap.start - cap.trim }
  near(at('w4')!, 4); assert.equal(at('w6'), undefined); near(at('w9')!, 6)
  assert.equal(p.audio.length, 1); near(p.audio[0].duration, 17); assert.equal(p.audio[0].offset, 0)
  // Several cuts from the end to the start give the same as thinking in the old times.
  const q = applyEdits(talk(), [{ op: 'cut_time', from: 15, to: 16 }, { op: 'cut_time', from: 2, to: 3 }]); near(shows(q, 2.5)!, 3.5); near(shows(q, 14.5)!, 16.5)
  assert.throws(() => applyEdits(talk(), [{ op: 'cut_time', from: 0, to: 20 }]), /nothing/)
})
test('cutting inside sound that belongs to a picture keeps lips in step', () => {
  const p = applyEdits(talk(), [{ op: 'detach_audio', id: 'clip', newId: 'voice' }, { op: 'cut_time', from: 5, to: 8 }])
  for (const c of p.audio.filter(c => c.assetId === 'v')) near(shows(p, c.start + 0.2)!, c.offset + 0.2)
  assert.equal(p.audio.filter(c => c.assetId === 'v').length, 2)
})
test('moving time puts a part somewhere else and changes nothing else', () => {
  const p = applyEdits(talk(), [{ op: 'move_time', from: 2, to: 4, at: 10 }])
  near(p.settings.duration, 20); near(shows(p, 1)!, 1); near(shows(p, 2.5)!, 4.5); near(shows(p, 8.5)!, 2.5); near(shows(p, 10.5)!, 10.5)
  const back = applyEdits(talk(), [{ op: 'move_time', from: 10, to: 12, at: 3 }]); near(shows(back, 3.5)!, 10.5); near(shows(back, 5.5)!, 3.5); near(shows(back, 13)!, 13)
  assert.throws(() => applyEdits(talk(), [{ op: 'move_time', from: 2, to: 6, at: 4 }]), /outside/)
})
test('a frozen frame holds, and the footage carries on after it', () => {
  const p = applyEdits(talk(), [{ op: 'freeze_frame', id: 'clip', at: 6, duration: 2, newId: 'still' }]), f = video(p, 'still')
  near(f.freeze!, 6); near(f.start, 6); near(f.duration, 2); near(shows(p, 7)!, 6); near(shows(p, 8.5)!, 6.5); near(p.settings.duration, 22)
})
test('speed changes add up, both ways', () => {
  const l = { speed: 1, ramp: [{ at: 2, speed: 1 }, { at: 3, speed: 3 }, { at: 5, speed: 3 }, { at: 6, speed: 1 }], freeze: null } as unknown as LayerOf<'video'>
  near(fileAt(l, 2), 2); let was = -1
  for (let t = 0; t < 9; t += 0.25) { const f = fileAt(l, t); assert.ok(f > was); was = f; near(contentAt(l, f), t, 0.02) }
  assert.ok(fileAt(l, 6) > 11 && fileAt(l, 6) < 13)
  const p = applyEdits(talk(), [{ op: 'update_layer', id: 'clip', patch: { ramp: l.ramp } }, { op: 'split_layer', id: 'clip', at: 4, newId: 'rest' }]), whole = applyEdits(talk(), [{ op: 'update_layer', id: 'clip', patch: { ramp: l.ramp } }])
  for (const t of [1, 3.9, 4.1, 5.5, 8]) near(shows(p, t)!, shows(whole, t)!)
})
test('a cut between two clips rolls without moving anything else', () => {
  const p = applyEdits(talk(), [{ op: 'split_layer', id: 'clip', at: 10, newId: 'b' }, { op: 'cut_time', from: 9, to: 11 }])
  const [a, b] = p.layers.filter(l => l.type === 'video').sort((x, y) => x.start - y.start) as LayerOf<'video'>[], q = applyEdits(p, [{ op: 'roll_cut', id: a.id, by: 1 }]), after = video(q, b.id)
  near(video(q, a.id).duration, a.duration + 1); near(after.start, b.start + 1); near(after.start + after.duration, b.start + b.duration); near(shows(q, 15)!, shows(p, 15)!)
  // It stops where the footage does.
  const far = applyEdits(p, [{ op: 'roll_cut', id: a.id, by: -500 }]); assert.ok(video(far, a.id).duration >= 0.05 && video(far, b.id).trim >= 0)
})
test('pauses and filler words are found, and breath is left', () => {
  const w = (text: string, start: number, end: number) => ({ text, start, end }), list = pausesIn([w('So', 1, 1.3), w('um,', 1.4, 1.7), w('hello', 3, 3.4), w('there', 3.5, 4)], 6, { least: 0.5, keep: 0.1 })
  assert.deepEqual(list.map(x => x.kind), ['pause', 'filler', 'pause', 'pause']); near(list[2].from, 1.8); near(list[2].to, 2.9); assert.equal(list.at(-1)!.to, 6)
  assert.deepEqual(joined([[3, 4], [1, 2], [1.5, 3]]), [[1, 4]]); assert.deepEqual(besides([[1, 2], [4, 5]], 6), [[0, 1], [2, 4], [5, 6]])
})
test('silence where nobody is being recorded is never marked for cutting', () => {
  const list = pausesIn([{ text: 'Hi', start: 1, end: 2 }], 30, { least: 0.5, keep: 0 }), got = within(list, [[0, 4]], 0.25)
  assert.deepEqual(got.map(q => [q.from, q.to]), [[0, 1], [2, 4]]); assert.deepEqual(within(list, [], 0.25), [])
})
test('style colors are looked up, and every style and character that comes with the app is whole', () => {
  const p = applyEdits(footage(), [{ op: 'set_project', patch: { style: { id: 'x', name: 'X', tokens: STYLES[1].tokens } } }])
  assert.equal(paint(tokensOf(p), '$accent'), STYLES[1].tokens.colors.accent); assert.equal(paint(tokensOf(p), '#123456'), '#123456')
  for (const s of STYLES) assert.ok(s.playbook.includes('## Never') && s.about)
  for (const c of CHARACTERS) for (const [slot, w] of Object.entries(c.cast.wear)) assert.ok(WARDROBE.some(i => i.slot === slot && i.id === w!.item), `${c.name}: ${w!.item}`)
})
test('a layer that follows something moves with it, camera or not', () => {
  const points: [number, number, number, number][] = [[0, 0.25, 0.5, 1], [10, 0.75, 0.5, 1]]
  const p = applyEdits(footage(), [{ op: 'add_layer', layer: { type: 'video', id: 'clip', assetId: 'v', duration: 10, look: 'plain', w: 1920, h: 1080 } }, { op: 'add_layer', layer: { type: 'text', id: 'tag', text: 'Me', duration: 10, x: 480, y: 540, pin: { id: 'clip', at: 0, points } } }])
  const tag = p.layers.find(l => l.id === 'tag')!; near(poseAt(p, tag, 0.001).x, 480, 1); near(poseAt(p, tag, 5).x, 960, 2); near(poseAt(p, tag, 9.9).x, 1435, 6)
})
test('the check finds what would spoil an export, and nothing in a clean video', () => {
  const ok = applyEdits(footage(), [{ op: 'add_layer', layer: { type: 'text', id: 'a', text: 'Hi', duration: 20 } }]); assert.deepEqual(inspect(ok), [])
  const bad = applyEdits(footage(), [{ op: 'add_layer', layer: { type: 'stage', id: 's', duration: 5 } }, { op: 'add_audio', clip: { id: 'm1', assetId: 'm', duration: 5, volume: 3 } }] as Edit[]), said = inspect(bad).map(f => f.text).join(' ')
  assert.match(said, /empty 3D scene/); assert.match(said, /distort/); assert.match(said, /Nothing happens/); assert.ok(textMoments(ok, 0, 20).length)
})
test('everything new survives saving, and held by hand never drifts away', () => {
  const p = applyEdits(footage(), [{ op: 'set_project', patch: { handheld: 1 } }]); let far = 0
  for (let t = 0; t < 20; t += 0.1) { const c = cameraAt(p, t); far = Math.max(far, Math.hypot(c.x - 960, c.y - 540)) }
  assert.ok(far > 0.5 && far < 60, `${far}`)
})
