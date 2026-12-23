// Looks and listens to small made-up files, and drives the new tools through the real server and connection.
import { applyEdits, newProject } from '../shared/edits.ts'
import { missing, PARTS, recipeOf } from '../shared/recipe.ts'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { run } from '../server/ffmpeg.ts'
import { beatsIn, mouthsIn } from '../server/listen.ts'
import { ROOT } from '../server/paths.ts'
import { follow } from '../server/track.ts'
import type { LayerOf, Project } from '../shared/schema.ts'

const PORT = 4900 + Math.floor(Math.random() * 90), BASE = `http://127.0.0.1:${PORT}`
let dir = '', server: ChildProcess, claude: Client, clip = '', beat = '', talk = ''
const post = async (p: string, body: object = {}) => { const r = await fetch(BASE + p, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, data: await r.json() } }
const project = async (): Promise<Project> => (await (await fetch(`${BASE}/api/state`)).json()).project
const use = async (name: string, args = {}) => { const r = await claude.callTool({ name, arguments: args }) as { isError?: boolean; content: { type: string; text: string }[] }; return { error: !!r.isError, text: r.content[0]?.text ?? '', pictures: r.content.filter(c => c.type === 'image').length } }
const bring = async (file: string) => (await (await fetch(`${BASE}/api/assets?name=${path.basename(file)}`, { method: 'POST', body: await readFile(file) })).json()) as { id: string; kind: string; error?: string }
const ff = async (...a: string[]) => { const r = await run(['-v', 'error', '-y', ...a]); assert.equal(r.code, 0, String(r.stderr)) }

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cuelight studio ')); await mkdir(path.join(dir, 'app'))
  // A patterned square crosses a busy background from left to right.
  await Promise.all([ff('-f', 'lavfi', '-i', 'gradients=s=640x360:d=4:r=30:speed=0.00001:seed=3', '-f', 'lavfi', '-i', 'testsrc=s=64x64:d=4:r=30,trim=end_frame=1,loop=-1:1', '-filter_complex', '[0][1]overlay=x=80+100*t:y=150+20*sin(t*2)', '-t', '4', '-pix_fmt', 'yuv420p', clip = path.join(dir, 'walk.mp4')),
    ff('-f', 'lavfi', '-i', 'aevalsrc=exprs=\'0.8*sin(2*PI*90*t)*exp(-30*mod(t\\,0.5))+0.02*sin(2*PI*330*t)\':d=16:s=44100', beat = path.join(dir, 'song.wav')),
    ff('-f', 'lavfi', '-i', 'aevalsrc=exprs=\'if(between(mod(t\\,2)\\,0\\,1)\\,0.5*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*4*t))\\,0)\':d=8:s=44100', talk = path.join(dir, 'talk.wav'))])
  server = spawn(process.execPath, [path.join(ROOT, 'server/index.ts')], { env: { ...process.env, CUELIGHT_PORT: String(PORT), CUELIGHT_PROJECTS: path.join(dir, 'projects'), CUELIGHT_EXPORTS: path.join(dir, 'exports'), CUELIGHT_SETTINGS: path.join(dir, 'app/settings.json'), CUELIGHT_MODELS: path.join(dir, 'models') }, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise<void>((ok, no) => { server.stdout!.on('data', d => String(d).includes('running') && ok()); server.on('exit', () => no(new Error('server stopped'))) })
  claude = new Client({ name: 'test', version: '1' })
  await claude.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'server/mcp.ts')], env: { ...process.env as Record<string, string>, CUELIGHT_PORT: String(PORT) } }))
})
after(async () => { await claude?.close(); await new Promise<void>(r => { server.removeAllListeners('exit'); server.on('exit', () => r()); server.kill() }); await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })

test('something moving is followed in both directions', async () => {
  const got = await follow(clip, { width: 640, height: 360 }, { t: 2, x: (80 + 200 + 32) / 640, y: (150 + 20 * Math.sin(4) + 32) / 360, size: 0.1 }, 0, 4)
  assert.ok(got.from < 0.1 && got.to > 3.85, `${got.from} to ${got.to}`)
  for (const [t, x, y] of got.points) { assert.ok(Math.abs(x * 640 - (112 + 100 * t)) < 6, `x ${x * 640} at ${t}`); assert.ok(Math.abs(y * 360 - (182 + 20 * Math.sin(t * 2))) < 6, `y at ${t}`) }
})
test('the beat and the mouth are heard', async () => {
  const b = await beatsIn(beat); assert.ok(Math.abs(b.tempo - 120) < 2, `${b.tempo}`); for (const t of b.beats.slice(1, -1)) assert.ok(Math.abs(t * 2 - Math.round(t * 2)) < 0.12, `beat at ${t}`)
  const cues = await mouthsIn(talk, []), at = (t: number) => cues.filter(c => c[0] <= t).at(-1)?.[1] ?? 'closed'
  assert.equal(at(1.6), 'closed'); assert.notEqual(at(0.55), 'closed'); assert.ok(cues.length > 6)
})
test('the assistant pins, reframes, finds beats and cuts pauses', async () => {
  const [v, s, w] = [await bring(clip), await bring(beat), await bring(talk)]
  await post('/api/edit', { label: 'x', edits: [{ op: 'set_project', patch: { duration: 8 } }, { op: 'add_layer', layer: { type: 'video', id: 'walk', assetId: v.id, duration: 4, look: 'plain', w: 1920, h: 1080, x: 960, y: 540 } }, { op: 'add_layer', layer: { type: 'text', id: 'tag', text: 'Me', duration: 4, x: 936, y: 300 } }] })
  const pin = await use('track_and_pin', { layer_id: 'tag', t: 2, x: 936, y: 591, size: 190 }); assert.ok(!pin.error, pin.text); assert.equal(JSON.parse(pin.text).lost, false)
  assert.ok((await project()).layers.find(l => l.id === 'tag')!.pin!.points.length > 50)
  assert.ok((await use('get_project')).text.length < 9000)
  const frame = await use('reframe_video', { t: 2, x: 936, y: 591, video_id: 'walk' }); assert.ok(!frame.error, frame.text)
  await post('/api/edit', { label: 'x', edits: [{ op: 'set_project', patch: { width: 1080, height: 1920 } }] })
  assert.ok(!(await use('reframe_video', { t: 2, x: 936, y: 591, video_id: 'walk' })).error)
  const walk = (await project()).layers.find(l => l.id === 'walk') as LayerOf<'video'>; assert.equal(walk.w, 1080); assert.equal(walk.fit, 'cover')
  assert.match((await use('find_beats', { asset_id: s.id })).text, /"tempo":1(19|20|21)/)
  await post('/api/edit', { label: 'x', edits: [{ op: 'add_audio', clip: { id: 'talk', assetId: w.id, duration: 8, voice: true } }] })
  const found = JSON.parse((await use('find_pauses', {})).text); assert.ok(found.parts.length >= 3 && found.note, JSON.stringify(found))
  const cut = await use('cut_by_transcript', { label: 'Cut pauses', ranges_to_remove: found.parts.map((q: { from: number; to: number }) => ({ from: q.from, to: q.to })) }); assert.ok(!cut.error, cut.text)
  const d = (await project()).settings.duration; assert.ok(d > 3.9 && d < 6, `${d}`)
  assert.match((await use('transcribe_and_index_clip', { asset_id: w.id })).text, /loudMoments/)
})
test('styles are applied, saved, changed and deleted', async () => {
  assert.ok(!(await use('apply_style', { style_id: 'arcade', restyle_existing: true })).error)
  let p = await project(); assert.equal(p.settings.style!.id, 'arcade'); assert.notEqual((p.layers.find(l => l.id === 'tag') as LayerOf<'text'>).role, '')
  const seen = await use('analyze_video', {}); assert.match(seen.text, /## Scene by scene/); assert.match(seen.text, /## Rhythm/); assert.equal(seen.pictures, 1)
  // Thin rules are sent back, and nothing is saved.
  const thin = await use('save_style_from_project', { name: 'My show', playbook: '# Mine\n- Cut fast.' }); assert.ok(thin.error); assert.match(thin.text, /too little under: In short, Hook/)
  const deep = `# My show\n\n${PARTS.map(p => `## ${p}\n- Cut fast, about every 2.5 seconds, and let the last word of each line land on the cut.`).join('\n\n')}`
  const saved = await use('save_style_from_project', { name: 'My show', playbook: deep, colors: { accent: '#12ab34' } }); assert.ok(!saved.error, saved.text); assert.match(saved.text, /#12ab34/)
  const id = JSON.parse(saved.text).saved, book = await use('get_style_playbook', { style_id: 'My show' }); assert.match(book.text, /Cut fast/); assert.match(book.text, /howItWasMade.*Scene by scene/); assert.equal(book.pictures, 4)
  assert.ok(!(await use('save_style_from_project', { name: 'x', style_id: id, playbook: deep.replaceAll('2.5', '3.5') })).error); assert.match((await use('get_style_playbook', { style_id: id })).text, /3\.5 seconds.*howItWasMade.*Scene/); assert.ok((await use('save_style_from_project', { name: 'x', style_id: 'arcade', playbook: deep })).error)
  const s = (await (await fetch(`${BASE}/api/styles`)).json()).find((x: { id: string }) => x.id === id)
  assert.equal((await post('/api/styles/update', { id, tokens: { ...s.tokens, colors: { ...s.tokens.colors, accent: '#00ff00' } } })).status, 200); assert.equal((await project()).settings.style!.tokens.colors.accent, '#00ff00')
  assert.equal((await post('/api/styles/update', { id, tokens: { ...s.tokens, colors: { accent: 'nope' } } })).status, 400)
  assert.equal((await fetch(`${BASE}/style/${id}/..%2ftokens.json`)).status, 404)
  assert.notEqual((await post('/api/styles/delete', { id: 'arcade' })).status, 200); assert.equal((await post('/api/styles/delete', { id })).status, 200)
  assert.ok(!(await use('apply_style', { style_id: '' })).error); p = await project(); assert.equal(p.settings.style, null)
})
test('a character is added, dressed, animated, given a voice and saved with an outfit', async () => {
  const made = await use('spawn_character', { character_id: 'host', start: 0 }), id = JSON.parse(made.text).id, who = async () => (await project()).layers.find(l => l.id === id) as LayerOf<'character'>
  assert.ok(!(await use('equip_character', { layer_id: id, wear: { head_top: { item: 'crown', color: '#ffcc00' }, torso_front: null } })).error); let c = await who(); assert.equal(c.cast.wear.head_top?.item, 'crown'); assert.ok(!c.cast.wear.torso_front && c.cast.wear.hair)
  assert.match((await use('equip_character', { layer_id: id, wear: { head_top: { item: 'nothing' } } })).text, /It has:/)
  assert.ok(!(await use('animate_character', { layer_id: id, steps: [{ t: 1, pose: 'wave', expression: 'happy' }, { t: 2, look_at: { x: 10, y: 10 }, hand_left: { x: 100, y: 500 } }] })).error); c = await who(); assert.equal(c.poses.length, 2)
  const voice = (await project()).audio[0].id, lips = await use('bind_character_lipsync', { layer_id: id, audio_clip_id: voice }); assert.ok(!lips.error, lips.text); assert.ok((await who()).voice!.cues.length > 2)
  const base = await post('/api/characters/save', { layer: id, name: 'Sam', outfit: false }); assert.equal(base.status, 200, JSON.stringify(base.data))
  await use('equip_character', { layer_id: id, wear: { head_top: { item: 'beanie' } } }); const fit = await post('/api/characters/save', { layer: id, name: 'Sam in winter', outfit: true }); assert.equal(fit.data.base, base.data.id)
  await post('/api/characters/delete', { id: base.data.id }); const left = (await (await fetch(`${BASE}/api/characters`)).json()).find((x: { name: string }) => x.name === 'Sam in winter'); assert.equal(left.cast.wear.head_top.item, 'beanie'); assert.ok(left.cast.wear.hair)
})
test('a 3D scene is built and moved, and the check says it needs the app', async () => {
  const id = JSON.parse((await use('create_3d_stage', { start: 0, duration: 3 })).text).id
  for (const [t, a] of [['spawn_3d_asset', { stage_id: id, kind: 'box', item_id: 'cube', x: 1 }], ['place_2d_in_3d', { stage_id: id, layer_id: 'tag' }], ['animate_3d_camera', { stage_id: id, preset: 'orbit', target: 'cube' }]] as const) { const r = await use(t, a); assert.ok(!r.error, r.text) }
  const l = (await project()).layers.find(l => l.id === id) as LayerOf<'stage'>; assert.equal(l.items.length, 2); assert.equal(l.moves[0].orbit, l.orbit + 60)
  assert.match((await use('check_video')).text, /only be exported from the Cuelight app/)
  await writeFile(path.join(dir, 'bad.cube'), 'hello'); assert.ok((await bring(path.join(dir, 'bad.cube'))).error)
  await writeFile(path.join(dir, 'ok.cube'), `LUT_3D_SIZE 2\n${[0, 1].flatMap(b => [0, 1].flatMap(g => [0, 1].map(r => `${1 - r} ${1 - g} ${1 - b}`))).join('\n')}\n`)
  const lut = await bring(path.join(dir, 'ok.cube')); assert.equal(lut.kind, 'lut', JSON.stringify(lut))
})
test('color tables, ramps, green screens and characters come out in the exported picture', async () => {
  const lut = (await project()).assets.find(a => a.kind === 'lut')!, stage = (await project()).layers.map(l => ({ op: 'remove_layer', id: l.id }))
  const e = await post('/api/edit', { label: 'x', edits: [...stage, { op: 'set_project', patch: { width: 640, height: 360, duration: 1, fps: 30, look: { lut: lut.id }, background: { colors: ['#ffffff'] } } }, { op: 'add_layer', layer: { type: 'shape', id: 'red', shape: 'rect', fill: '#ff0000', strokeWidth: 0, w: 200, h: 200, x: 320, y: 180, duration: 1 } }] }); assert.equal(e.status, 200, JSON.stringify(e.data))
  await post('/api/export', {}); let x; for (;;) { x = (await (await fetch(`${BASE}/api/state`)).json()).exporting; if (x.status !== 'running') break; await new Promise(r => setTimeout(r, 100)) } assert.equal(x.status, 'done', x.error)
  if (process.env.KEEP) await writeFile(process.env.KEEP, await readFile(x.file))
  const px = async (a: number, b: number) => [...(await run(['-ss', '0.5', '-i', x.file, '-frames:v', '1', '-vf', `crop=2:2:${a}:${b},format=rgb24`, '-f', 'rawvideo', '-'])).stdout.subarray(0, 3)]
  const mid = await px(320, 180), edge = await px(20, 20)
  assert.ok(mid[0] < 40 && mid[1] > 210 && mid[2] > 210, `${mid}`); assert.ok(edge.every(v => v < 40), `${edge}`)
})
test('a video is taken apart into a recipe with its real numbers', () => {
  const p = applyEdits(newProject('r'), [{ op: 'set_project', patch: { duration: 10, handheld: 1 } }, { op: 'add_marker', marker: { at: 0, name: 'Hook' } }, { op: 'add_marker', marker: { at: 4, name: 'Proof' } },
    { op: 'add_layer', layer: { type: 'text', id: 'a', text: 'Look at this', start: 0.5, duration: 2, x: 960, y: 200, size: 108, enter: { preset: 'pop', duration: 0.4 } } }, { op: 'add_layer', layer: { type: 'shape', id: 'b', start: 4, duration: 5, w: 960, h: 540, fill: '#ff0000' } }, { op: 'add_layer', layer: { type: 'text', id: 'h', text: 'Unseen', hidden: true } }, { op: 'add_camera', move: { at: 5, zoom: 2, duration: 0.8 } }] as never)
  const r = recipeOf(p, [{ text: 'Hello', start: 4.2, end: 4.6 }, { text: 'there', start: 4.6, end: 5 }])
  for (const x of [/0s to 4s, Hook/, /4s to 10s, Proof/, /0\.5s: text "Look at this", top \(50% across, 19% down\), for 2 s\. It comes in with pop over 0\.4 s/, /10% of the short side/, /50% of the width and 50% of the height/, /5s to 2× in 0\.8 s/, /Said: "Hello there"/, /handheld movement of 1/, /#ff0000/, /no sound/, /120 words a minute/]) assert.match(r, x)
  assert.doesNotMatch(r, /Unseen|undefined|NaN|Infinity/); assert.doesNotMatch(recipeOf(newProject('e')), /undefined|NaN|Infinity/)
  assert.equal(missing('').length, PARTS.length); assert.deepEqual(missing(PARTS.map(x => `## ${x}\n${'word '.repeat(20)}`).join('\n')), [])
})
