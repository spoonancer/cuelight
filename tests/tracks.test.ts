// Tracks, and sound that has been separated from its video.
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyEdits, EditError, newProject, parseProject, type Edit } from '../shared/edits.ts'
import type { Project } from '../shared/schema.ts'
import { stack } from '../shared/lanes.ts'
import { isLive } from '../shared/motion.ts'
import { meets, silent } from '../shared/tracks.ts'

const film = () => applyEdits({ ...newProject('t'), assets: [{ id: 'clip', name: 'clip.mp4', kind: 'video', file: 'clip.mp4', width: 1920, height: 1080, duration: 20, hasAudio: true }] }, [
  { op: 'add_layer', layer: { id: 'one', type: 'video', assetId: 'clip', start: 0, duration: 4, trim: 1 } }, { op: 'add_layer', layer: { id: 'two', type: 'video', assetId: 'clip', start: 4, duration: 4, trim: 8 } }])
const layer = (p: Project, id: string) => p.layers.find(l => l.id === id)!, sound = (p: Project, id: string) => p.audio.find(c => c.id === id)!
/** What must hold after any edit: every clip has a track of the right kind, none share a moment, and layers are listed back to front. */
function sane(p: Project) {
  const kind = new Map(p.tracks.map(t => [t.id, t.kind])), rank = new Map(p.tracks.map((t, i) => [t.id, i]))
  assert.equal(kind.size, p.tracks.length)
  for (const [list, k] of [[p.layers, 'video'], [p.audio, 'audio']] as const) list.forEach((a, i) => {
    assert.equal(kind.get(a.track), k, `${a.id} is on "${a.track}"`)
    for (const b of list.slice(i + 1)) assert.ok(a.track !== b.track || !meets(a, b), `${a.id} and ${b.id} collide on ${a.track}`)
  })
  for (let i = 1; i < p.layers.length; i++) assert.ok(rank.get(p.layers[i].track)! >= rank.get(p.layers[i - 1].track)!)
  for (const t of p.tracks) assert.ok(!t.auto || [...p.layers, ...p.audio].some(x => x.track === t.id), `${t.id} is empty`)
  for (const c of p.audio) assert.ok(!c.link || p.layers.some(l => l.id === c.link))
  parseProject(structuredClone(p))
}

test('hundreds of random edits never leave two clips in one place or change what covers what', () => {
  let seed = 7
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  let done = 0
  for (let run = 0; run < 12; run++) {
    let p = film()
    for (let i = 0; i < 70; i++) {
      const l = p.layers[rnd(p.layers.length)] ?? { id: 'x', start: 0, duration: 1 }, c = p.audio[rnd(p.audio.length || 1)] ?? { id: 'x', start: 0, duration: 1 }, t = p.tracks[rnd(p.tracks.length || 1)]?.id ?? '', at = rnd(200) / 10
      const e = ([{ op: 'add_layer', layer: { type: 'text', text: 'hi', start: at, duration: 0.5 + rnd(50) / 10 } }, { op: 'add_layer', index: rnd(6), layer: { type: 'video', assetId: 'clip', start: at, duration: 3 } }, { op: 'update_layer', id: l.id, patch: { start: at } }, { op: 'update_layer', id: l.id, patch: { duration: 0.5 + rnd(60) / 10 } }, { op: 'update_layer', id: l.id, patch: { track: t } },
        { op: 'detach_audio', id: l.id }, { op: 'attach_audio', id: l.id }, { op: 'split_layer', id: l.id, at: l.start + l.duration / 2 }, { op: 'split_audio', id: c.id, at: c.start + c.duration / 2 }, { op: 'update_audio', id: c.id, patch: { start: at } }, { op: 'duplicate_layer', id: l.id, start: at }, { op: 'remove_layer', id: l.id }, { op: 'remove_audio', id: c.id },
        { op: 'reorder_layer', id: l.id, index: rnd(8) }, { op: 'shift_time', from: at, by: rnd(2) ? 1.5 : -0.7 }, { op: 'move_track', id: t, index: rnd(4) }, { op: 'update_track', id: t, patch: { locked: !rnd(5) } }, { op: 'add_layer', layer: { type: 'text', text: 'hi', start: at, duration: 2 } }] as Edit[])[rnd(18)]
      const was = p
      try { p = applyEdits(p, [e]) } catch (x) { if (!(x instanceof EditError)) throw x; continue }
      done++; sane(p)
      // Moving or trimming one layer must not reorder any others.
      if (e.op === 'update_layer' && !('track' in e.patch)) { const rest = p.layers.filter(x => x.id !== e.id); rest.forEach((a, i) => rest.slice(i + 1).forEach(b => { if (meets(a, b)) assert.ok(was.layers.findIndex(x => x.id === a.id) < was.layers.findIndex(x => x.id === b.id)) })) }
    }
  }
  assert.ok(done > 400, `${done} edits went through`)
})
test('older projects keep the rows and the stacking they were shown with', () => {
  const p = applyEdits(film(), [{ op: 'add_layer', layer: { id: 'title', type: 'text', text: 'Hi', start: 3, duration: 3 } }, { op: 'detach_audio', id: 'one', newId: 's' }])
  const { tracks: _, ...rest } = p, old = { ...rest, version: 2, layers: p.layers.map(({ track: _, ...l }) => l), audio: p.audio.map(({ track: _, link: __, ...c }) => c) }
  const q = parseProject(JSON.parse(JSON.stringify(old))), rows = stack(p.layers, true)
  sane(q); for (const l of q.layers) assert.equal(l.track, `v-${rows.get(l.id)! + 1}`)
  assert.deepEqual(q.layers.map(l => l.id), ['one', 'two', 'title'])
})
test('clips moved together stay on their tracks', () => {
  const p = film(), q = applyEdits(p, [{ op: 'update_layer', id: 'one', patch: { start: 2 } }, { op: 'update_layer', id: 'two', patch: { start: 6 } }])
  assert.equal(q.tracks.length, 1); assert.equal(layer(q, 'one').track, layer(p, 'one').track)
})
test('a clip can be sent to a track, over or under what is there', () => {
  const p = applyEdits(film(), [{ op: 'add_layer', layer: { id: 'title', type: 'text', text: 'Hi', start: 1, duration: 2 } }, { op: 'add_layer', layer: { id: 'late', type: 'text', text: 'Hi', start: 10, duration: 2 } }])
  const base = layer(p, 'one').track
  assert.equal(layer(applyEdits(p, [{ op: 'update_layer', id: 'late', patch: { track: base } }]), 'late').track, base)
  const under = applyEdits(p, [{ op: 'update_layer', id: 'title', patch: { track: base } }]); sane(under); assert.deepEqual(under.layers.map(l => l.id).slice(0, 2), ['title', 'one'].slice(0, 2))
  assert.throws(() => applyEdits(p, [{ op: 'update_layer', id: 'late', patch: { track: 'nope' } }]), /no picture track/)
})
test('separated sound moves and splits with its video, and is trimmed on its own', () => {
  const p = applyEdits(film(), [{ op: 'detach_audio', id: 'one', newId: 'a1' }, { op: 'detach_audio', id: 'two', newId: 'a2' }])
  assert.equal((layer(p, 'one') as { volume: number }).volume, 0); assert.deepEqual([sound(p, 'a2').start, sound(p, 'a2').offset, sound(p, 'a2').duration], [4, 8, 4])
  // The second speaker is heard half a second before they are seen.
  const j = applyEdits(p, [{ op: 'update_audio', id: 'a2', patch: { start: 3.5, offset: 7.5, duration: 4.5 } }]); sane(j)
  assert.equal(layer(j, 'two').start, 4)
  const synced = (q: Project, l: string, a: string) => assert.ok(Math.abs((layer(q, l).trim - layer(q, l).start) - (sound(q, a).offset - sound(q, a).start)) < 1e-6, `${l} and ${a} drifted apart`)
  for (const q of [applyEdits(j, [{ op: 'update_layer', id: 'two', patch: { start: 9 } }]), applyEdits(j, [{ op: 'update_audio', id: 'a2', patch: { start: 6 } }]), applyEdits(j, [{ op: 'update_layer', id: 'two', patch: { start: 0 } }]), applyEdits(j, [{ op: 'shift_time', from: 4, by: 2 }]), applyEdits(j, [{ op: 'update_layer', id: 'two', patch: { start: 5 } }, { op: 'update_audio', id: 'a2', patch: { start: 4.5 } }])]) { sane(q); synced(q, 'two', 'a2') }
  assert.equal(sound(applyEdits(j, [{ op: 'shift_time', from: 4, by: 2 }]), 'a2').start, 5.5)
  const cut = applyEdits(j, [{ op: 'split_layer', id: 'two', at: 6, newId: 'three' }]), half = cut.audio.find(c => c.link === 'three')!
  synced(cut, 'two', 'a2'); synced(cut, 'three', half.id); assert.equal(half.start, 6)
  const back = applyEdits(j, [{ op: 'attach_audio', id: 'two' }]); assert.equal(back.audio.length, 1); assert.equal((layer(back, 'two') as { volume: number }).volume, 1)
  assert.throws(() => applyEdits(j, [{ op: 'update_layer', id: 'two', patch: { speed: 2 } }]), /speed/)
  assert.equal(sound(applyEdits(j, [{ op: 'remove_layer', id: 'two' }]), 'a2').link, '')
})
test('tracks can be hidden, muted and locked', () => {
  const p = applyEdits(film(), [{ op: 'detach_audio', id: 'one', newId: 'a1' }]), v = layer(p, 'one').track, a = sound(p, 'a1').track
  const q = applyEdits(p, [{ op: 'update_track', id: v, patch: { hidden: true } }, { op: 'update_track', id: a, patch: { muted: true } }])
  assert.ok(isLive(p, layer(p, 'one'), 1)); assert.ok(!isLive(q, layer(q, 'one'), 1)); assert.ok(silent(q, sound(q, 'a1')))
  const l = applyEdits(p, [{ op: 'update_track', id: v, patch: { locked: true } }])
  for (const e of [{ op: 'update_layer', id: 'one', patch: { x: 1 } }, { op: 'remove_layer', id: 'one' }, { op: 'split_layer', id: 'one', at: 2 }]) assert.throws(() => applyEdits(l, [e]), /locked/)
  assert.notEqual(layer(applyEdits(l, [{ op: 'add_layer', layer: { id: 'n', type: 'text', text: 'x', start: 15 } }]), 'n').track, v)
  const named = applyEdits(p, [{ op: 'add_track', track: { id: 'broll', kind: 'video', name: 'B-roll' } }]); assert.ok(named.tracks.some(t => t.id === 'broll'))
})
