import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import http from 'node:http'
import { z } from 'zod'
import { editSchema } from '../shared/edits.ts'
import { guide } from '../shared/guide.ts'
import { CAPTION_LOOKS, color, FONTS, type Layer, type Project } from '../shared/schema.ts'
import { groups } from '../shared/words.ts'
import { recipeSchema } from '../shared/synth.ts'
import { stepLabel } from '../shared/steps.ts'
import { closeSounds, remaining, type SoundState } from '../shared/sound.ts'
import { VERSION } from '../shared/version.ts'

// Claude starts its own copy of this file. It holds no project data: every call goes to the running
// editor, so Claude and the person always work on the same project.
const BASE = `http://127.0.0.1:${process.env.CUELIGHT_PORT ?? 4747}`
type State = { project: Project; canUndo: boolean; canRedo: boolean; log: { label: string; source: string }[]; exporting: { status: string; done: number; total: number; file: string; error: string; encoder: string; seconds: number } }

async function call<T>(path: string, body?: object): Promise<T> {
  let res: { ok: boolean; text: string }
  // fetch gives up after five minutes, and a long piece of music can take longer.
  try {
    res = await new Promise((ok, no) => {
      const req = http.request(BASE + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' } }, r => { const d: Buffer[] = []; r.on('data', x => d.push(x)); r.on('error', no); r.on('end', () => ok({ ok: (r.statusCode ?? 500) < 300, text: Buffer.concat(d).toString() })) })
      req.on('error', no); req.end(body && JSON.stringify(body))
    })
  } catch { throw new Error('Cuelight is not open. Ask the user to open the Cuelight app, then try again.') }
  const data = JSON.parse(res.text) as T & { error?: string }
  if (!res.ok) throw new Error(data.error ?? 'The editor returned an error.')
  return data
}
type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
const say = (...content: Content[]) => ({ content })
const text = (v: unknown): Content => ({ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) })
const EMPTY = new Set(['trim', 'rotation', 'hidden', 'space', 'name', 'letterSpacing', 'padding'])

/** Leaves out values that are off or empty, to keep long projects readable. */
const brief = (o: object) => Object.fromEntries(Object.entries(o).filter(([k, v]) =>
  !(Array.isArray(v) && !v.length) && !(EMPTY.has(k) && (!v || v === 'world')) && !((k === 'scale' || k === 'opacity') && v === 1) && !((k === 'enter' || k === 'exit') && v.preset === 'none')))

/** Captions as lines instead of thousands of single words. */
const readable = (l: Layer, whole: boolean) => {
  if (l.type !== 'captions') return l
  const { words, heard: _, ...rest } = l, lines = groups(words, l.perCaption)
  return { ...rest, captions: whole ? lines.map(g => ({ at: Math.round((g[0].start + l.start - l.trim) * 100) / 100, text: g.map(w => w.text).join(' ') })) : `${lines.length} captions. Read this layer by its id to see them` }
}

const server = new McpServer({ name: 'cuelight', version: VERSION }, {
  instructions: 'Cuelight is the video editor open on the user\'s screen. Call get_guide once before your first edit, then get_project. Edit with edit_project, and check your work with render_frames. The user sees every change live and can undo it. For anything only they can do, such as recording the screen, the guide names the button to press.',
})
/** The app's own assistant shows its steps itself. Any other app is shown by name, so it's clear who is editing. */
const BUILT_IN = process.env.CUELIGHT_ASSISTANT === '1'
const seen = (step = '') => {
  const c = server.server.getClientVersion()
  if (!BUILT_IN && c) void call('/api/apps/seen', { app: c.title || c.name, step }).catch(() => {})
}
server.server.oninitialized = () => { seen(); setInterval(() => seen(), 30000).unref() }
const register = server.registerTool.bind(server) as (name: string, config: { inputSchema?: unknown }, run: (...a: any[]) => unknown) => unknown
server.registerTool = ((name: string, config: { inputSchema?: unknown }, run: (...a: any[]) => unknown) => register(name, config, (...a) => { seen(stepLabel(name, config.inputSchema ? a[0] : {})); return run(...a) })) as typeof server.registerTool
const read = { readOnlyHint: true, openWorldHint: false }, write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }

server.registerTool('get_guide', { title: 'Read the editing guide', description: 'How to edit in Cuelight: every layer type with its fields, what each motion, effect and camera setting does, sound, cutting, every edit operation, and what the user can do by hand in the app. Read once before the first edit.', annotations: read }, async () => say(text(guide())))

server.registerTool('get_project', {
  title: 'Read the project', description: 'The open project: settings, layers, camera moves, audio, markers, imported files and recent changes. Pass layer ids to read only those.',
  inputSchema: { layerIds: z.array(z.string()).optional() }, annotations: read,
}, async ({ layerIds }) => {
  const s = await call<State>('/api/state'), p = s.project
  if (layerIds) return say(text(p.layers.filter(l => layerIds.includes(l.id)).map(l => readable(l, true))))
  return say(text({ settings: p.settings, layers: p.layers.map(l => brief(readable(l, false))), camera: p.camera, audio: p.audio.map(brief), tracks: p.tracks.map(brief), markers: p.markers, assets: p.assets.map(({ file: _, original: o, ...a }) => o ? { ...a, original: { width: o.width, height: o.height } } : a), recentChanges: s.log.slice(-10).map(l => `${l.source}: ${l.label}`) }))
})

server.registerTool('edit_project', {
  title: 'Edit the video', description: 'Applies a list of edits as one undo step. All succeed or none do. See get_guide for the operations and fields.',
  inputSchema: { label: z.string().max(120).describe('short description the user sees in their history, such as "Add the terminal scene"'), edits: z.array(editSchema).min(1).max(300) }, annotations: write,
}, async ({ label, edits }) => {
  const before = (await call<State>('/api/state')).project
  await call('/api/edit', { edits, label, source: 'claude' })
  const p = (await call<State>('/api/state')).project
  const ids = (x: Project) => [...x.layers, ...x.camera, ...x.audio, ...x.markers, ...x.tracks].map(i => i.id), old = new Set(ids(before))
  const late = p.layers.filter(l => l.start + l.duration > p.settings.duration + 0.01).map(l => l.id)
  return say(text({ applied: edits.length, newIds: ids(p).filter(i => !old.has(i)), projectDuration: p.settings.duration, ...(late.length ? { runPastTheEnd: late } : {}) }))
})

server.registerTool('render_frames', {
  title: 'Look at frames', description: 'Draws up to 8 moments of the video exactly as they will export, and lists where each layer sits: its centre, its size, and pastEdgeBy when it runs off the picture. Use it to check your work.',
  inputSchema: { times: z.array(z.number().min(0)).min(1).max(8), width: z.number().int().min(320).max(1920).default(960) }, annotations: read,
}, async a => {
  const list = await call<{ t: number; image: string; layers: unknown[] }[]>('/api/frames', a)
  return say(...list.flatMap((f): Content[] => [text(`${f.t}s ${JSON.stringify(f.layers)}`), { type: 'image', data: f.image, mimeType: 'image/jpeg' }]))
})

server.registerTool('create_visual', {
  title: 'Create a visual', description: 'Adds a picture you draw as SVG (chart, diagram, icon, map, illustration) to the project\'s files and returns its asset id for an image layer. Give the svg width, height and viewBox. Fonts available: "CL Sans Regular", "CL Sans Semibold", "CL Sans Heavy", "CL Mono Regular", "CL Mono Heavy", "CL Serif Regular", "CL Poster Regular". Leave the background out for transparency.',
  inputSchema: { name: z.string().max(80), svg: z.string().max(2_000_000) }, annotations: write,
}, async a => say(text(await call('/api/assets/svg', a))))

server.registerTool('create_image', {
  title: 'Create an image', description: 'Makes a photo or illustration with the user\'s ChatGPT plan, adds it to the project\'s files and returns its asset id for an image layer, a browser block or the wallpaper. A last resort: draw it with create_visual or build it from layers unless it has to look like a real photo or a painting. Takes one or two minutes and uses several times as much of the plan as a message, so make one image at a time and only what is needed. Use create_visual for charts, diagrams and icons.',
  inputSchema: { name: z.string().max(60), prompt: z.string().max(4000).describe('what the picture shows, its style, light and framing'), shape: z.enum(['wide', 'tall', 'square']).default('wide'), transparent: z.boolean().default(false).describe('cut out, with nothing behind it') }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
}, async a => say(text(await call('/api/image', { ...a, source: 'claude' }))))

const language = z.string().regex(/^[a-z]{2,3}$/).optional().describe('the language spoken, such as "en" or "es". Leave out to have it recognized')
server.registerTool('get_transcript', {
  title: 'Read what is said', description: 'Listens to the speech in the video and returns it as lines with the timeline seconds each one is heard. Runs on the user\'s computer for free, the first time in about a tenth of the length of the footage, then at once. Use it to find moments, cut talking footage and time things to words. Needs the listening model from Settings > Local AI.',
  inputSchema: { language }, annotations: read,
}, async a => say(text(await call('/api/transcript', a))))
server.registerTool('add_captions', {
  title: 'Add captions', description: 'Listens to the speech in the video and adds one captions layer timed to every word, as one undo step. If there already is one, its words are made again, which loses corrections, and its look is kept. To only change how captions look or fix a word, use edit_project with update_layer or caption_text instead. Free, on the user\'s computer.',
  inputSchema: { language, look: z.object({ look: z.enum(CAPTION_LOOKS).optional().describe('how the word being said stands out'), font: z.enum(FONTS).optional(), size: z.number().min(8).max(600).optional(), color: color.optional(), activeColor: color.optional(), background: color.optional(), outline: z.number().min(0).max(60).optional(), uppercase: z.boolean().optional(), perCaption: z.number().int().min(1).max(120).optional().describe('most letters shown at once: 32 for wide videos, 18 for tall ones, 10 for one or two words at a time'), y: z.number().optional() }).default({}) }, annotations: write,
}, async a => { const r = await call<{ id: string; words: number }>('/api/captions', { ...a, source: 'claude' }); return say(text({ ...r, next: 'Read the layer by its id to check names and unusual words, and fix them with caption_text.' })) })
server.registerTool('local_help', {
  title: 'Hand off a small job', description: 'Gives a small, dull text job to a model on the user\'s computer, which uses none of their plan. Good for long text with simple rules: fixing spelling, tidying a transcript, pulling out names, sorting or shortening lines, first drafts of chapters. It is much weaker than you, sees only what you send, and can\'t edit the video. Give exact instructions with a short example, and check the answer.',
  inputSchema: { instructions: z.string().min(1).max(6000), text: z.string().max(400000).default('').describe('the text to work on'), transcript: z.boolean().default(false).describe('work on what is said in the video instead of text. Each line starts with its time, as [m:ss]'), list: z.boolean().default(false).describe('true to get a list back instead of text') }, annotations: read,
}, async a => say(text(await call('/api/local/help', a))))

const spends = { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
const level = z.number().min(0).max(4), fades = { fadeIn: z.number().min(0).max(60).optional(), fadeOut: z.number().min(0).max(60).optional() }
const short = z.string().max(80).describe('short description the user sees, such as "Add clicks and whooshes"')

server.registerTool('sound_info', { title: 'Check sound', description: 'Whether ElevenLabs is connected, credits left, the user\'s chosen models and voice, and the voices available. Free.', annotations: read }, async () => {
  const s = await call<SoundState>('/api/sound')
  return say(text({ connected: s.account === 'ready', creditsLeft: remaining(s), chosen: s.prefs, limitPerRequest: s.prefs.cap, speechModels: s.models.map(({ id, name }) => ({ id, name })), voices: s.voices.slice(0, 120).map(({ id, name, detail }) => ({ id, name, detail })) }))
})
server.registerTool('sound_library', {
  title: 'Look in the sound library', description: 'Sounds the user already has from earlier videos: effects, music, voiceovers and their own. Free. Look here before making a sound. Use one only if its description and length fit the moment on screen; if nothing does, make a better one, which is then saved here too.',
  inputSchema: { search: z.string().max(100).default('').describe('what you need, in a few words, such as "mouse click". Anything sharing a word comes back, closest first, so read the descriptions before choosing. Leave empty for everything'), kind: z.enum(['effect', 'music', 'speech', 'other']).optional() }, annotations: read,
}, async ({ search, kind }) => {
  const s = await call<SoundState>('/api/sound'), found = closeSounds(s.library, search).filter(x => !kind || x.kind === kind)
  return say(text({ total: s.library.length, found: found.length, sounds: found.slice(0, 100).map(x => ({ id: x.id, name: x.name, kind: x.kind, description: x.text.slice(0, 300), seconds: Math.round(x.seconds * 100) / 100 })) }))
})
server.registerTool('use_saved_sounds', {
  title: 'Use sounds from the library', description: 'Places sounds from sound_library on the timeline as one undo step. Costs no credits and needs no ElevenLabs key. Returns asset ids to reuse with add_audio.',
  inputSchema: { label: short, sounds: z.array(z.object({ id: z.string().describe('id from sound_library'), at: z.array(z.object({ start: z.number().min(0).describe('timeline seconds'), volume: level.default(0.5), duration: z.number().min(0.05).optional().describe('shorter than the sound, to cut it off'), ...fades })).min(1).max(200) })).min(1).max(50) }, annotations: write,
}, async ({ label, sounds }) => say(text(await call('/api/sound/place', { label, source: 'claude', items: sounds }))))
server.registerTool('create_code_sounds', {
  title: 'Make sounds with code', description: 'Makes sounds from tones, noise, filters and envelopes you describe, and places them on the timeline as one undo step. Free: no ElevenLabs key and no credits. The first choice when sound_library has nothing that fits. It does clicks, pops, typing, whooshes, chimes, alerts, impacts, risers, hums, retro sounds and simple tunes well. It can\'t do voices, real instruments, animals, crowds or recordings of the real world. get_guide has recipes to start from. Each sound is saved to the library. Returns asset ids to reuse with add_audio.',
  inputSchema: { label: short, sounds: z.array(z.object({
    name: z.string().min(1).max(60).describe('says what sets it apart, such as "Soft laptop click"'), description: z.string().max(300).default('').describe('what it sounds like, to find it again later'), kind: z.enum(['effect', 'music']).default('effect').describe('music gets quieter by itself while someone speaks'),
    recipe: recipeSchema, at: z.array(z.object({ start: z.number().min(0).describe('timeline seconds'), volume: level.default(0.4), duration: z.number().min(0.05).optional().describe('shorter than the sound, to cut it off'), ...fades })).max(200).default([]),
  })).min(1).max(20) }, annotations: write,
}, async ({ label, sounds }) => say(text(await call('/api/sound/code', { label, source: 'claude', items: sounds.map(({ description, ...s }) => ({ ...s, text: description })) }))))
server.registerTool('create_sound_effects', {
  title: 'Make sound effects', description: 'Generates sound effects with ElevenLabs and places them on the timeline as one undo step. Costs credits, so only for realistic or complex sounds that sound_library doesn\'t have and create_code_sounds can\'t do well. Each is saved to the library for later videos. Costs the user about 40 credits per second of each different effect, so list one effect once and give it every start time where it repeats. Silence at the beginning is trimmed, so "start" is when the sound is heard. Returns asset ids to reuse with add_audio.',
  inputSchema: { label: short, effects: z.array(z.object({
    name: z.string().max(60).describe('says what sets it apart, so it is easy to find and choose later: "Soft laptop click", not "Click 2"'), prompt: z.string().min(1).max(450).describe('what is heard, concretely: source, character, length. "Single crisp mouse click, close, dry"'),
    seconds: z.number().min(0.5).max(30).describe('0.5 to 2 suits most effects'), loop: z.boolean().default(false).describe('for room tone and other backgrounds'),
    at: z.array(z.object({ start: z.number().min(0).describe('timeline seconds'), volume: level.default(0.5), duration: z.number().min(0.05).optional().describe('shorter than the sound, to cut it off'), ...fades })).min(1).max(200),
  })).min(1).max(20) }, annotations: spends,
}, async ({ label, effects }) => say(text(await call('/api/sound/generate', { label, source: 'claude', items: effects.map(({ prompt, ...e }) => ({ kind: 'effect', text: prompt, ...e })) }))))
server.registerTool('create_music', {
  title: 'Make music', description: 'Generates a music track with ElevenLabs and places it. Only when the user asked for music. Costs roughly 900 credits per minute.',
  inputSchema: { label: short, name: z.string().max(60), prompt: z.string().min(1).max(4000).describe('genre, mood, instruments, tempo and how it develops. Don\'t name artists or songs'), seconds: z.number().min(3).max(600), instrumental: z.boolean().default(true), start: z.number().min(0).default(0), volume: level.default(0.25).describe('0.25 to 0.4. It gets quieter by itself while someone speaks'), ...fades }, annotations: spends,
}, async ({ label, name, prompt, seconds, instrumental, start, volume, fadeIn, fadeOut = 1.5 }) => say(text(await call('/api/sound/generate', { label, source: 'claude', items: [{ kind: 'music', text: prompt, name, seconds, instrumental, at: [{ start, volume, fadeIn, fadeOut }] }] }))))
server.registerTool('create_voiceover', {
  title: 'Make a voiceover', description: 'Speaks text with ElevenLabs and places it. Only when the user asked for a voiceover. Costs about 1 credit per character. Send one line per part of the video, so each can start with its scene. Uses the user\'s chosen voice and model unless they asked for another. Returns each length in seconds: check that lines don\'t overlap, then move them or the scenes to fit.',
  inputSchema: { label: short, lines: z.array(z.object({ name: z.string().max(60), text: z.string().min(1).max(10000).describe('only words to be spoken; v3 and v4 models also take tags such as [whispers] or [laughs]'), start: z.number().min(0), volume: level.default(1) })).min(1).max(30), voice: z.string().optional().describe('voice id from sound_info'), model: z.string().optional() }, annotations: spends,
}, async ({ label, lines, voice, model }) => say(text(await call('/api/sound/generate', { label, source: 'claude', items: lines.map(l => ({ kind: 'speech', text: l.text, name: l.name, voice, model, at: [{ start: l.start, volume: l.volume }] })) }))))

if (BUILT_IN) {
  server.registerTool('set_tasks', {
    title: 'Keep your list of steps', description: 'Your list of steps for this request, shown to the user as progress. Send the whole list each time. Call it before the first edit of anything bigger than a small change, and again whenever a step is finished. Cuelight sends you back to work if you stop with steps left.',
    inputSchema: { tasks: z.array(z.object({ text: z.string().min(1).max(100).describe('a few plain words, such as "Animate the landing"'), state: z.enum(['todo', 'doing', 'done']) })).max(20) }, annotations: write,
  }, async a => { await call('/api/assistant/tasks', a); const left = a.tasks.filter(t => t.state !== 'done').length; return say(text(left ? `${left} left. Keep going.` : 'All done.')) })
  server.registerTool('use_attachment', {
    title: 'Use an attached file', description: 'Adds a file the user attached for you to look at to the project\'s files, and returns its asset. Only when the user wants the file itself in the video.',
    inputSchema: { id: z.string().describe('the attachment\'s id, such as att-1a2b3c4d') }, annotations: write,
  }, async a => say(text(await call('/api/attach/use', a))))
  server.registerTool('ask_user', {
    title: 'Ask the user', description: 'Asks the user one question and waits for the answer. Use it before building when the request leaves open something that changes the whole result, or when only the user can decide. The user can always type their own answer instead of choosing.',
    inputSchema: { question: z.string().min(1).max(300), options: z.array(z.object({ label: z.string().min(1).max(60), detail: z.string().max(140).default('').describe('what choosing it means') })).max(6).default([]).describe('two to four choices, the one you would pick first'), many: z.boolean().default(false).describe('true if several can be chosen') }, annotations: read,
  }, async a => say(text((await call<{ answer: string }>('/api/assistant/ask', a)).answer)))
}

server.registerTool('import_file', {
  title: 'Import a file', description: 'Copies an image, sound or video from this computer into the project and returns its asset id. Only use paths the user gave you.',
  inputSchema: { path: z.string().describe('full path') }, annotations: write,
}, async a => say(text(await call('/api/assets/path', a))))

server.registerTool('undo', { title: 'Undo or redo', description: 'Steps back through the shared history. The latest step may be the user\'s own, so check recentChanges first.', inputSchema: { redo: z.boolean().default(false) }, annotations: write },
  async ({ redo }) => { const r = await call<{ entry: { label: string; source: string } | null }>(redo ? '/api/redo' : '/api/undo', { one: true }); return say(text(r.entry ? `${redo ? 'Redid' : 'Undid'} "${r.entry.label}" (${r.entry.source})` : 'Nothing to change.')) })

server.registerTool('export_video', {
  title: 'Export the video', description: 'Starts an export and returns at once; the file goes in the exports folder and never replaces an older one. Call export_status for progress.',
  inputSchema: {
    name: z.string().max(80).optional(), from: z.number().min(0).optional(), to: z.number().min(0).optional(),
    quality: z.union([z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]).optional().describe('pixels on the short side: 1440 is 2K, 2160 is 4K. Leave out for the project\'s own quality'),
    format: z.enum(['mp4', 'prores']).default('mp4'), transparent: z.boolean().default(false).describe('ProRes only: leaves out the wallpaper'),
  }, annotations: write,
}, async a => say(text(await call('/api/export', a))))
server.registerTool('export_status', { title: 'Check the export', description: 'Progress of the current or latest export.', annotations: read }, async () => say(text((await call<State>('/api/state')).exporting)))

await server.connect(new StdioServerTransport())
