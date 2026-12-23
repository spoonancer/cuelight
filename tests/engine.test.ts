import assert from 'node:assert/strict'
import test from 'node:test'
import { stack } from '../shared/lanes.ts'
import { applyEdits, newProject } from '../shared/edits.ts'
import { actionsOf, cameraAt, endOf, isLive, poseAt, typed, valueAt } from '../shared/motion.ts'

const base = () => applyEdits(newProject('t'), [
  { op: 'add_layer', layer: { type: 'terminal', id: 'term', start: 1, duration: 6, x: 600, y: 500 } },
  { op: 'add_layer', layer: { type: 'cursor', id: 'mouse', duration: 10, x: 1800, y: 1000, moves: [
    { at: 2, duration: 1, action: 'drag', target: 'term', x: 1200, y: 600 }, { at: 4, duration: 0.5, action: 'close', target: 'term' }] } },
])

test('a failed edit changes nothing and says which one', () => {
  const p = base()
  assert.throws(() => applyEdits(p, [{ op: 'update_layer', id: 'term', patch: { x: 1 } }, { op: 'remove_layer', id: 'nope' }]), /Edit 2 of 2.*nope/)
  assert.throws(() => applyEdits(p, [{ op: 'update_layer', id: 'term', patch: { colour: 1 } }]), /colour/)
  assert.throws(() => applyEdits(p, [{ op: 'update_layer', id: 'term', patch: { x: NaN } }]))
  assert.equal(p.layers[0].x, 600)
})
test('dragging carries the window and closing ends it', () => {
  const p = base(), w = p.layers[0]
  assert.equal(poseAt(p, w, 1.9).x, 600)
  assert.deepEqual([poseAt(p, w, 3.2).x, poseAt(p, w, 3.2).y], [1200, 600])
  assert.ok(Math.abs(endOf(p, w) - 4.78) < 1e-9)
  assert.ok(isLive(p, w, 4.7) && !isLive(p, w, 4.8))
  // While dragging, the pointer keeps the same grip on the title bar.
  const leg = actionsOf(p).legs.get('mouse')![1]
  assert.equal(leg.x - 1200, -1100 * 0.12)
})
test('removing a window removes the mouse jobs that used it', () => {
  const p = applyEdits(base(), [{ op: 'remove_layer', id: 'term' }])
  assert.equal(p.layers[0].type === 'cursor' && p.layers[0].moves.length, 0)
})
test('splitting keeps the picture the same on both sides', () => {
  const p = applyEdits(newProject('t'), [{ op: 'add_layer', layer: { type: 'text', id: 'a', start: 1, duration: 4, animations: [{ prop: 'x', at: 0, duration: 4, to: 0 }] } }])
  const q = applyEdits(p, [{ op: 'split_layer', id: 'a', at: 3, newId: 'b' }])
  for (const t of [3, 3.5, 4.9]) assert.equal(poseAt(q, q.layers[1], t).x, poseAt(p, p.layers[0], t).x)
  assert.equal(q.layers[0].duration + q.layers[1].duration, 4)
})
test('an interrupted move continues from where it was', () => {
  const s = [{ at: 0, duration: 2, to: 10, ease: 'linear' as const }, { at: 1, duration: 1, to: 0, ease: 'linear' as const }]
  assert.equal(valueAt(0, s, 1), 5); assert.equal(valueAt(0, s, 1.5), 2.5); assert.equal(valueAt(0, s, 9), 0)
})
test('camera arrives and holds', () => {
  const p = applyEdits(newProject('t'), [{ op: 'add_camera', move: { at: 1, duration: 1, x: 300, y: 200, zoom: 2 } }])
  assert.deepEqual(cameraAt(p, 0), { x: 960, y: 540, zoom: 1 })
  assert.ok(Math.abs(cameraAt(p, 5).zoom - 2) < 1e-9 && cameraAt(p, 5).x === 300)
})
test('typing is repeatable and finishes on time', () => {
  const s = 'npm run build'
  assert.equal(typed(s, s.length / 20, 20, 3), s.length); assert.equal(typed(s, 0, 20, 3), 0)
  let last = 0
  for (let t = 0; t < 1; t += 0.01) { const n = typed(s, t, 20, 3); assert.ok(n >= last); last = n }
})

test('timeline rows are shared, never overlap, and still show what is on top', () => {
  const lines = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, start: i * 2, duration: 2 }))
  assert.equal(new Set(stack(lines, true).values()).size, 1)
  const mixed = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, start: i * 37 % 50, duration: 1 + i * 13 % 9 })), meet = (a: typeof mixed[0], b: typeof mixed[0]) => a.start < b.start + b.duration && b.start < a.start + a.duration
  for (const order of [true, false]) { const rows = stack(mixed, order); mixed.forEach((a, i) => mixed.slice(i + 1).forEach(b => { if (meet(a, b)) { assert.notEqual(rows.get(a.id), rows.get(b.id)); if (order) assert.ok(rows.get(b.id)! > rows.get(a.id)!) } })) }
})
