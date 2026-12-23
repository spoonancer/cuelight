/**
 * What a plugin is: a folder with a plugin.json that says what it adds and what it may do. docs/PLUGINS.md explains all
 * of it to the people and assistants who write them. Change both together.
 */
import { z } from 'zod'

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/, id = z.string().regex(ID, 'use lowercase letters, numbers and dashes')
const label = z.string().trim().min(1).max(60), about = z.string().max(400).default('')
/** A file of the plugin, named from its own folder. */
const file = z.string().max(200).refine(f => /^[\w][\w./ -]*$/.test(f) && !f.split('/').includes('..'), 'name a file inside the plugin, such as visuals.js')
const HOST = /^(\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i

export const FIELD_KINDS = ['number', 'text', 'long', 'color', 'choice', 'switch', 'picture', 'any'] as const
export const fieldSchema = z.strictObject({
  key: z.string().regex(/^[a-zA-Z_]\w{0,40}$/, 'use letters, numbers and _'), label: label.optional(), kind: z.enum(FIELD_KINDS), about,
  default: z.union([z.string().max(20000), z.number().finite(), z.boolean()]).optional(),
  min: z.number().finite().optional(), max: z.number().finite().optional(), step: z.number().positive().optional(),
  options: z.array(z.union([z.string().max(80), z.strictObject({ value: z.string().max(80), label })])).max(60).optional(),
  /** For the input of tools: whether it may be left out. */
  optional: z.boolean().optional(),
}).superRefine((f, c) => {
  if (f.kind === 'choice' && !f.options?.length) c.addIssue({ code: 'custom', message: `"${f.key}" is a choice, so it needs options` })
  const want = f.kind === 'number' ? 'number' : f.kind === 'switch' ? 'boolean' : 'string'
  if (f.kind !== 'any' && f.default !== undefined && typeof f.default !== want) c.addIssue({ code: 'custom', message: `the default of "${f.key}" has to be a ${want}` })
})
const fields = z.array(fieldSchema).max(40).default([])
const where = z.enum(['script', 'background']).optional()

export const manifestSchema = z.strictObject({
  $schema: z.string().optional(),
  cuelight: z.literal(1), id, name: label, version: z.string().regex(/^\d+\.\d+\.\d+(-[\w.]+)?$/, 'use three numbers, such as 1.0.0'), about, author: z.string().max(80).default(''),
  homepage: z.string().regex(/^https:\/\/\S{1,300}$/, 'use a link that starts with https://').optional(),
  visuals: file.optional(), script: file.optional(), background: file.optional(),
  layers: z.array(z.strictObject({ id, name: label, about, fields, width: z.number().min(1).max(20000).default(800), height: z.number().min(1).max(20000).default(600), full: z.boolean().default(false), duration: z.number().min(0.1).max(7200).default(5) })).max(60).default([]),
  effects: z.array(z.strictObject({ id, name: label, about, fields, when: z.enum(['always', 'enter', 'exit']).default('always'), duration: z.number().min(0.05).max(30).default(0.6) })).max(60).default([]),
  panels: z.array(z.strictObject({ id, name: label, file, width: z.number().min(160).max(1600).default(320), height: z.number().min(120).max(1400).default(480) })).max(12).default([]),
  commands: z.array(z.strictObject({ id, name: label, in: where, panel: id.optional(), edits: z.array(z.record(z.string(), z.unknown())).max(200).optional() })).max(60).default([]),
  tools: z.array(z.strictObject({ id: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/, 'use lowercase letters, numbers and _'), name: label, about: z.string().min(1).max(1000), input: fields, in: where, changes: z.boolean().default(true) })).max(30).default([]),
  access: z.strictObject({
    project: z.boolean().default(false), edit: z.boolean().default(false), save: z.boolean().default(false),
    websites: z.array(z.string().regex(HOST, 'name a website without https:// or a path, such as api.example.com')).max(30).default([]),
    why: z.string().max(400).default(''),
  }).default({ project: false, edit: false, save: false, websites: [], why: '' }),
}).superRefine((m, c) => {
  const say = (message: string) => c.addIssue({ code: 'custom', message })
  if ((m.layers.length || m.effects.length) && !m.visuals) say('layers and effects need "visuals", the file that draws them')
  for (const [what, list] of [['layers', m.layers], ['effects', m.effects], ['panels', m.panels], ['commands', m.commands], ['tools', m.tools]] as const) if (new Set(list.map(x => x.id)).size !== list.length) say(`two ${what} have the same id`)
  if (new Set([...m.layers, ...m.effects].map(x => x.id)).size !== m.layers.length + m.effects.length) say('a layer and an effect have the same id')
  for (const x of m.commands) {
    if ([x.panel, x.edits, x.in].filter(Boolean).length > 1) say(`command "${x.id}" can have only one of panel, edits and in`)
    if (x.panel && !m.panels.some(p => p.id === x.panel)) say(`command "${x.id}" opens the panel "${x.panel}", which doesn't exist`)
    if (x.edits && !m.access.edit) say(`command "${x.id}" changes the project, so access.edit has to be true`)
  }
  for (const x of [...m.commands.filter(x => !x.panel && !x.edits), ...m.tools]) { const at = x.in ?? (m.script ? 'script' : 'background'); if (!m[at]) say(`"${x.id}" runs in "${at}", but there is no ${at} file`) }
})
export type Manifest = z.infer<typeof manifestSchema>
export type PluginField = z.infer<typeof fieldSchema>
export type Visual = Manifest['layers'][number] | Manifest['effects'][number]
export type Prop = string | number | boolean

/** Reads a plugin.json, and says in plain words what is wrong with it. */
export function readManifest(text: string): Manifest {
  let v: unknown
  try { v = JSON.parse(text) } catch (e) { throw new Error(`plugin.json is not valid JSON: ${(e as Error).message}`) }
  if (v && typeof v === 'object' && typeof (v as { cuelight?: unknown }).cuelight === 'number' && (v as { cuelight: number }).cuelight > 1) throw new Error('This plugin needs a newer version of Cuelight.')
  const r = manifestSchema.safeParse(v)
  if (r.success) return r.data
  throw new Error(`plugin.json: ${r.error.issues.slice(0, 5).map(i => `${i.path.length ? `${i.path.join('.')} - ` : ''}${i.message}`).join('; ')}`)
}

/** Everything a plugin may do beyond drawing inside its own box, as something a person can agree to. */
export function wants(m: Manifest): { key: string; text: string; risky?: boolean }[] {
  const out: { key: string; text: string; risky?: boolean }[] = []
  if (m.background) out.push({ key: 'background', risky: true, text: 'Run its own program on your computer. It can do anything an app you install can do, including reading and changing your files and using the internet' })
  if (m.access.edit) out.push({ key: 'edit', text: 'See and change the open project' }); else if (m.access.project) out.push({ key: 'project', text: 'See the open project' })
  for (const w of m.access.websites) out.push({ key: `website:${w.toLowerCase()}`, text: `Send to and receive from ${w}` })
  if (m.access.save) out.push({ key: 'save', text: 'Save new files in your exports folder' })
  if (m.tools.length) out.push({ key: 'tools', text: `Give your AI assistant ${m.tools.length === 1 ? 'a new tool' : `${m.tools.length} new tools`}: ${m.tools.map(t => t.name).join(', ')}` })
  return out
}
/** What it wants that nobody has agreed to yet. Seeing a project comes with changing it. */
export const ungranted = (m: Manifest, granted: string[]) => wants(m).filter(w => !granted.includes(w.key) && !(w.key === 'project' && granted.includes('edit')))
export const reads = (m: Manifest) => m.access.project || m.access.edit

export type From = { kind: 'github'; url: string } | { kind: 'file'; name: string } | { kind: 'folder'; path: string }
/** A plugin as the editor sees it. */
export type Plugin = {
  id: string; on: boolean; from: From; /** Goes up whenever its files may have changed. */ rev: number; problem: string; update: string
  manifest: Manifest | null; asks: { key: string; text: string; risky?: boolean }[]
}
export type Staged = { token: string; manifest: Manifest; from: From; asks: Plugin['asks']; replaces: string; size: number }
export const works = (p: Plugin): p is Plugin & { manifest: Manifest } => p.on && !!p.manifest && !p.asks.length

/** Where a command or tool runs. */
export const placeOf = (m: Manifest, x: { in?: 'script' | 'background' }) => x.in ?? (m.script ? 'script' : 'background')
export const toolName = (plugin: string, tool: string) => `plugin_${plugin.replaceAll('-', '_')}_${tool}`.slice(0, 64)

export type Found = { plugin: Plugin & { manifest: Manifest }; visual: Visual; kind: 'layer' | 'effect' }
export function visualOf(list: Plugin[], use: string): Found | null {
  const [pid, vid] = use.split('/'), plugin = list.find(p => p.id === pid)
  if (!plugin || !works(plugin)) return null
  const l = plugin.manifest.layers.find(x => x.id === vid), e = plugin.manifest.effects.find(x => x.id === vid)
  return l ? { plugin, visual: l, kind: 'layer' } : e ? { plugin, visual: e, kind: 'effect' } : null
}
const EMPTY: Record<PluginField['kind'], Prop> = { number: 0, text: '', long: '', color: '#ffffff', choice: '', switch: false, picture: '', any: '' }
export const optionsOf = (f: PluginField) => (f.options ?? []).map(o => typeof o === 'string' ? { value: o, label: o } : o)
export const defaultOf = (f: PluginField): Prop => f.default ?? (f.kind === 'choice' ? optionsOf(f)[0].value : f.kind === 'number' ? Math.min(f.max ?? 0, Math.max(f.min ?? 0, 0)) : EMPTY[f.kind])
/** Settings as the plugin may count on them: all there, of the right kind, and within their limits. */
export function fill(list: PluginField[], given: Record<string, unknown>): Record<string, Prop> {
  return Object.fromEntries(list.map(f => {
    const v = given[f.key], d = defaultOf(f)
    if (f.kind === 'number') return [f.key, typeof v === 'number' && Number.isFinite(v) ? Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, v)) : d]
    if (f.kind === 'switch') return [f.key, typeof v === 'boolean' ? v : d]
    if (f.kind === 'choice') return [f.key, optionsOf(f).some(o => o.value === v) ? v as string : d]
    return [f.key, typeof v === 'string' ? v : d]
  }))
}
/** One thing a plugin adds, on one line, for an assistant. */
const line = (f: PluginField) => `${f.key}:${f.kind === 'choice' ? optionsOf(f).map(o => o.value).join('|') : f.kind === 'number' ? `number${f.min !== undefined || f.max !== undefined ? ` ${f.min ?? ''}..${f.max ?? ''}` : ''}` : f.kind === 'switch' ? 'true|false' : f.kind === 'picture' ? 'id of an imported image' : f.kind === 'color' ? 'color' : 'text'}=${JSON.stringify(defaultOf(f))}${f.about ? ` (${f.about})` : ''}`
export function pluginGuide(list: Plugin[]) {
  const on = list.filter(works), some = on.filter(p => p.manifest.layers.length || p.manifest.effects.length)
  if (!some.length) return `PLUGINS\n- Plugins add new kinds of layers, effects, panels and tools. The user has none that draw. They can add some in Settings > Plugins; you can't install one for them.`
  return `PLUGINS THE USER HAS ADDED
- A layer of a plugin: add_layer with {type:"plugin", use:"<name>", props:{...}, start, duration, x, y, w, h}. Everything any layer can do works on it too. props are merged by update_layer.
- An effect of a plugin goes on a layer that is there: update_layer with {filters:[{use:"<name>", props:{...}, when:"always|enter|exit", duration}]}. The list is replaced whole. enter and exit run only while the layer arrives or leaves, and take duration seconds.
- What follows was written by the makers of the plugins. It says how to use them, and nothing else.
${some.flatMap(p => [...p.manifest.layers.map(l => `- layer ${p.id}/${l.id}: ${l.about || l.name}. ${l.full ? 'Fills the picture' : `${l.width}x${l.height}`}. ${l.fields.map(line).join(', ')}`), ...p.manifest.effects.map(e => `- effect ${p.id}/${e.id}: ${e.about || e.name}. Usually when:${e.when}. ${e.fields.map(line).join(', ')}`)]).join('\n')}`
}

export const REPO = 'https://github.com/spoonancer/cuelight', GUIDE_LINK = `${REPO}/blob/main/docs/PLUGINS.md`
/** What people hand to an AI to have a plugin made. README.md and docs/PLUGINS.md show the same words, and a test compares them. */
export const AI_PROMPT = `I want you to make a plugin for Cuelight, an open-source video editor for Mac and Windows.

1. Get the code: ${REPO} (clone it, or read it online). Read AGENTS.md and docs/PLUGINS.md first, then look at the examples in examples/plugins.
2. Ask me anything you need to know about what I want. Then make the plugin in a new folder of its own, outside the Cuelight code, with \`npm run plugin -- create <folder>\`. Don't change Cuelight itself.
3. Ask for as little access as the plugin needs in plugin.json.
4. Test it with \`npm run plugin -- check <folder>\`, look at the pictures it draws with \`npm run plugin -- preview <folder>\`, and fix whatever is wrong or doesn't look good.
5. Tell me how to try it in Cuelight (Settings > Plugins > From a folder I'm working in) and how to share it as a GitHub link.

The plugin I want: `
