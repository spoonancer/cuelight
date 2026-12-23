import assert from 'node:assert/strict'
import test from 'node:test'
import { build, MAIN_PANELS, PANEL_INFO, PRESETS, sound, type Preset } from '../shared/layout.ts'
import { appSettingsSchema } from '../shared/settings.ts'

type Node = { type: string; size: number; data: Node[] | { views: string[] } }
test('every ready-made layout shows each panel once and fills the window exactly', () => {
  for (const name of Object.keys(PRESETS) as Preset[]) for (const [w, h] of [[1468, 834], [1000, 620], [2540, 1380]]) {
    const j = build(PRESETS[name].plan, w, h), seen: string[] = []
    const walk = (n: Node, wide: number, high: number, row: boolean) => {
      if (n.type === 'leaf') { for (const v of (n.data as { views: string[] }).views) { seen.push(v); if (w >= 1400) assert.ok(wide >= PANEL_INFO[v as 'media'].w && high >= PANEL_INFO[v as 'media'].h, `${name}: ${v} is ${wide}×${high}`) } return }
      const kids = n.data as Node[], all = row ? wide : high
      assert.ok(Math.abs(kids.reduce((a, k) => a + k.size, 0) - all) <= kids.length, `${name} fills its space`)
      for (const k of kids) walk(k, row ? k.size : wide, row ? high : k.size, !row)
    }
    walk(j.grid.root as unknown as Node, w, h, true)
    assert.equal(new Set(seen).size, seen.length); for (const id of MAIN_PANELS) assert.ok(seen.includes(id), `${name} shows ${id}`); assert.ok(sound(JSON.stringify(j)))
  }
})
test('a layout that is damaged or from another version is refused', () => {
  for (const bad of ['', '{', 'null', '{}', '{"panels":{}}', '{"grid":{},"panels":{"gone":{"contentComponent":"gone"}}}', '{"grid":{},"panels":{"player":{"contentComponent":"x"}}}']) assert.equal(sound(bad), null)
})
test('settings keep layouts and window places, and drop broken ones', () => {
  const s = appSettingsSchema.parse({ layout: 'x', workspaces: [{ name: 'Mine', layout: 'y' }], popped: { player: { left: -1200, top: 10, width: 900, height: 600 } }, timeline: 300, assistant: false })
  assert.equal(s.workspaces[0].name, 'Mine'); assert.equal(s.popped.player.left, -1200); assert.ok(!('timeline' in s))
  assert.deepEqual(appSettingsSchema.parse({ workspaces: [{ name: '' }], popped: { player: { left: 'x' } }, layout: 5 }).popped, {})
})
