/** Plugins: finding, installing, updating and running them. Drawing and sandboxed scripts happen in the window: web/src/plugin. */
import { fork, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import dns from 'node:dns/promises'
import path from 'node:path'
import { EditError, type Edit } from '../shared/edits.ts'
import { readManifest, ungranted, wants, works, reads, visualOf, placeOf, toolName, fill, type From, type Manifest, type Plugin, type Staged } from '../shared/plugins.ts'
import { EXPORTS, PORT, safeName, script, SETTINGS } from './paths.ts'
import { saveSection, section } from './settings.ts'
import { asked, filesOf, LARGEST, MANY, MB, pluginIn, untar, type Entry } from './unpack.ts'

export const PLUGIN_DIR = path.join(path.dirname(SETTINGS), 'plugins'), DATA_DIR = path.join(path.dirname(SETTINGS), 'plugin-data')
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/, GITHUB = process.env.CUELIGHT_GITHUB ?? 'https://codeload.github.com', RAW = process.env.CUELIGHT_GITHUB ?? 'https://raw.githubusercontent.com'
/** What is remembered about each plugin, apart from its own files. */
type Kept = { on: boolean; granted: string[]; from: From }
type Editor = {
  project(): unknown; edit(edits: Edit[], label: string, source: 'you' | 'claude'): void; frame(t: number, width: number): Promise<string>
  importFile(name: string, data: Buffer): Promise<unknown>; exportVideo(o: Record<string, unknown>): Promise<string>; exportsReady(): Promise<void>
  /** Has the window with the editor in it do something. */
  window(plugin: string, kind: string, name: string, input: unknown): Promise<unknown>
}

/** What a link to GitHub points at. A bare owner/name works too. */
export function repo(link: string) {
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([\w-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([\w.-]+)(?:\/(.*?))?)?\/?(?:[?#].*)?$/.exec(link.trim())
  if (!m || /^https?:/.test(link) && !/github\.com\//.test(link) || m[1].includes('.') || m[2] === '..') return null
  let folder = ''; try { folder = decodeURIComponent(m[4] ?? '').replace(/\/?plugin\.json$/, '') } catch { return null }
  if (folder.split('/').includes('..')) return null
  return { owner: m[1], name: m[2], ref: m[3] ?? 'HEAD', folder, url: `https://github.com/${m[1]}/${m[2]}${m[3] ? `/tree/${m[3]}${folder ? `/${folder}` : ''}` : ''}` }
}
const newer = (a: string, b: string) => { const p = (v: string) => v.split(/[.-]/).map(x => /^\d+$/.test(x) ? Number(x) : 0), [x, y] = [p(a), p(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return a !== b && b.includes('-') }

export { filesOf, pluginIn } from './unpack.ts'
export class Plugins {
  list: Plugin[] = []
  #kept: Record<string, Kept> = {}
  #revs = new Map<string, number>(); #problems = new Map<string, string>(); #updates = new Map<string, string>()
  #staged = new Map<string, { files: Entry[]; staged: Staged }>()
  #watching = new Map<string, { dir: string; w: FSWatcher }>()
  #running = new Map<string, Background>()
  #tell: () => void
  #editor: Editor
  constructor(tell: () => void, editor: Editor) { this.#tell = tell; this.#editor = editor }

  folder(id: string) { const k = this.#kept[id]; return k?.from.kind === 'folder' ? k.from.path : path.join(PLUGIN_DIR, id) }
  find(id: unknown) { const p = this.list.find(p => p.id === id); if (!p) throw new EditError('That plugin is not installed.'); return p }
  #live(id: unknown) { const p = this.find(id); if (!works(p)) throw new EditError(`The plugin ${p.manifest?.name ?? p.id} is turned off.`); return p }

  async load() {
    const saved = section('plugins'); this.#kept = saved && typeof saved === 'object' ? { ...saved as Record<string, Kept> } : {}
    // A folder that someone put there by hand shows up too, turned off.
    for (const d of await readdir(PLUGIN_DIR, { withFileTypes: true }).catch(() => [])) if (d.isDirectory() && ID.test(d.name) && !this.#kept[d.name]) this.#kept[d.name] = { on: false, granted: [], from: { kind: 'file', name: d.name } }
    await this.refresh()
  }
  /** One at a time, so what an earlier look found never replaces what a later one did. */
  refresh() { return this.#fresh = this.#fresh.catch(() => {}).then(() => this.#look()) }
  #fresh: Promise<void> = Promise.resolve()
  async #look() {
    const list = await Promise.all(Object.entries(this.#kept).filter(([id]) => ID.test(id)).map(async ([id, k]): Promise<Plugin | null> => {
      const dir = this.folder(id), had = this.list.find(p => p.id === id)
      const base = { id, on: k.on, from: k.from, rev: this.#revs.get(id) ?? 1, update: this.#updates.get(id) ?? '' }
      if (!existsSync(dir)) return k.from.kind === 'folder' ? { ...base, problem: `The folder ${dir} is gone.`, manifest: null, asks: [] } : null
      try {
        const manifest = readManifest(await readFile(path.join(dir, 'plugin.json'), 'utf8'))
        if (manifest.id !== id) throw new Error(`The id in plugin.json changed to "${manifest.id}". Remove the plugin and add it again.`)
        const gone = filesOf(manifest).find(f => !existsSync(path.join(dir, f)))
        return { ...base, manifest, asks: ungranted(manifest, k.granted), problem: gone ? `The file ${gone} is missing.` : this.#problems.get(id) ?? '' }
      // While a maker is typing, the file may be half finished. What worked before goes on working.
      } catch (e) { return { ...base, manifest: had?.manifest ?? null, asks: had?.asks ?? [], problem: (e as Error).message } }
    }))
    this.list = list.filter(p => p !== null).sort((a, b) => (a.manifest?.name ?? a.id).localeCompare(b.manifest?.name ?? b.id))
    for (const [id, b] of this.#running) { const p = this.list.find(p => p.id === id); if (!p || !works(p) || !p.manifest.background || b.rev !== p.rev) { b.stop(); this.#running.delete(id) } }
    this.#watch(); this.#tell()
  }
  #save() { return saveSection({ plugins: this.#kept }) }
  /** Plugins that are being worked on are loaded again as soon as one of their files is saved. */
  #watch() {
    const dirs = new Map(this.list.filter(p => p.from.kind === 'folder' && existsSync(this.folder(p.id))).map(p => [p.id, this.folder(p.id)]))
    for (const [id, on] of this.#watching) if (dirs.get(id) !== on.dir) { on.w.close(); this.#watching.delete(id) }
    for (const [id, dir] of dirs) if (!this.#watching.has(id)) {
      let timer: NodeJS.Timeout | undefined
      try {
        const w = watch(dir, { recursive: true }, (_, f) => { if (f && /(^|[\\/])(\.|node_modules|preview)/.test(String(f))) return; clearTimeout(timer); timer = setTimeout(() => { this.#revs.set(id, (this.#revs.get(id) ?? 1) + 1); this.#problems.delete(id); void this.refresh() }, 200) })
        w.on('error', () => {}); w.unref(); this.#watching.set(id, { dir, w })
      } catch { /* changes are still seen when the plugin is turned off and on */ }
    }
  }
  /** A file the window needs: only from inside the plugin's own folder, even when a link in it points elsewhere. */
  async file(id: string, name: string) {
    const p = this.list.find(p => p.id === id); if (!p?.manifest) return null
    const root = await realpath(this.folder(id)).catch(() => ''), full = await realpath(path.resolve(root, name)).catch(() => '')
    return root && full.startsWith(root + path.sep) ? { dir: path.dirname(full), name: path.basename(full) } : null
  }
  async assets(id: string) {
    const dir = path.join(this.folder(this.find(id).id), 'assets'), out: string[] = []; let size = 0
    for (const f of await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) if (f.isFile() && !f.name.startsWith('.')) { const full = path.join(f.parentPath, f.name); size += (await lstat(full)).size; if (size > LARGEST) throw new EditError('The assets of this plugin are too large.'); out.push(`assets/${path.relative(dir, full).split(path.sep).join('/')}`) }
    return out.slice(0, MANY)
  }

  /** Gets a plugin ready to look at. Nothing of it runs, and nothing is installed, until the person agrees. */
  async stage(o: { link?: string; packed?: Buffer; name?: string; folder?: string }): Promise<Staged> {
    let from: From, got: { manifest: Manifest; files: Entry[] }
    if (o.folder) {
      const dir = path.resolve(o.folder); from = { kind: 'folder', path: dir }
      const text = await readFile(path.join(dir, 'plugin.json'), 'utf8').catch(() => { throw new EditError('There is no plugin.json in that folder.') })
      got = { manifest: asked(() => readManifest(text)), files: [] }
      const gone = filesOf(got.manifest).find(f => !existsSync(path.join(dir, f))); if (gone) throw new EditError(`plugin.json names the file ${gone}, which isn't there.`)
    } else if (o.packed) { from = { kind: 'file', name: String(o.name ?? 'plugin').slice(0, 120) }; const { packed } = o; got = pluginIn(asked(() => untar(packed))) }
    else {
      const r = repo(o.link ?? ''); if (!r) throw new EditError('Paste a link to a plugin on GitHub, such as https://github.com/name/plugin.')
      from = { kind: 'github', url: r.url }
      const packed = await download(`${GITHUB}/${r.owner}/${r.name}/tar.gz/${encodeURIComponent(r.ref)}`, 80 * MB, 'GitHub')
      // GitHub puts everything in a folder named after the repository and its last change.
      got = pluginIn(asked(() => untar(packed, 400 * MB)).map(f => ({ ...f, name: f.name.replace(/^[^/]+\//, '') })), r.folder)
    }
    const { manifest, files } = got, had = this.list.find(p => p.id === manifest.id), token = randomUUID()
    const staged: Staged = { token, manifest, from, asks: wants(manifest), replaces: had ? had.manifest?.version ?? 'broken' : '', size: files.reduce((n, f) => n + f.data.length, 0) }
    if (this.#staged.size > 5) this.#staged.clear()
    this.#staged.set(token, { files, staged }); return staged
  }
  /** The person looked at it and agreed to everything it asks for. */
  async accept(token: unknown) {
    const s = this.#staged.get(String(token)); if (!s) throw new EditError('That was a while ago. Add the plugin again.')
    this.#staged.delete(String(token)); await this.#install(s.files, s.staged, s.staged.asks.map(a => a.key)); return s.staged.manifest.id
  }
  async #install(files: Entry[], { manifest, from }: Staged, granted: string[], on = true) {
    const { id } = manifest, dir = path.join(PLUGIN_DIR, id)
    this.#running.get(id)?.stop(); this.#running.delete(id)
    if (from.kind !== 'folder') {
      const tmp = path.join(PLUGIN_DIR, `.new-${randomUUID().slice(0, 8)}`), old = path.join(PLUGIN_DIR, `.old-${randomUUID().slice(0, 8)}`)
      try {
        for (const f of files) { const to = path.join(tmp, f.name); await mkdir(path.dirname(to), { recursive: true }); await writeFile(to, f.data) }
        const had = existsSync(dir); if (had) await rename(dir, old)
        await rename(tmp, dir).catch(async e => { if (had) await rename(old, dir); throw e })
      } finally { await Promise.all([tmp, old].map(d => rm(d, { recursive: true, force: true }).catch(() => {}))) }
    }
    this.#kept[id] = { on, granted, from }; this.#revs.set(id, (this.#revs.get(id) ?? 1) + 1); this.#problems.delete(id); this.#updates.delete(id)
    await this.#save(); await this.refresh()
  }
  async turn(id: unknown, on: boolean) { const p = this.find(id); this.#kept[p.id].on = on; if (on) { this.#problems.delete(p.id); this.#revs.set(p.id, p.rev + 1) } await this.#save(); await this.refresh() }
  /** Agrees to what a new version asks for on top of before. */
  async allow(id: unknown) { const p = this.find(id); if (!p.manifest) return; this.#kept[p.id] = { ...this.#kept[p.id], on: true, granted: wants(p.manifest).map(w => w.key) }; await this.#save(); await this.refresh() }
  async remove(id: unknown) {
    const p = this.find(id), k = this.#kept[p.id]; this.#running.get(p.id)?.stop(); this.#running.delete(p.id); delete this.#kept[p.id]; this.#problems.delete(p.id); this.#updates.delete(p.id)
    // A folder someone is working in stays where it is.
    if (k.from.kind !== 'folder') await rm(path.join(PLUGIN_DIR, p.id), { recursive: true, force: true })
    await rm(path.join(DATA_DIR, `${p.id}.json`), { force: true }); await this.#save(); await this.refresh()
  }
  async problem(id: unknown, text: string, off: boolean) {
    const p = this.list.find(p => p.id === id); if (!p || this.#problems.get(p.id) === text && !off) return
    this.#problems.set(p.id, text.slice(0, 1200)); if (off && p.on) { this.#kept[p.id].on = false; await this.#save() } await this.refresh()
  }
  /** Looks on GitHub for newer versions. */
  async look() {
    await Promise.all(this.list.map(async p => {
      if (p.from.kind !== 'github' || !p.manifest) return
      const r = repo(p.from.url)!
      try { const m = readManifest((await download(`${RAW}/${r.owner}/${r.name}/${r.ref}/${r.folder ? `${r.folder}/` : ''}plugin.json`, MB, 'GitHub')).toString('utf8')); if (m.id === p.id && newer(m.version, p.manifest.version)) this.#updates.set(p.id, m.version); else this.#updates.delete(p.id) } catch { /* offline, or the plugin moved */ }
    }))
    await this.refresh()
  }
  async update(id: unknown) {
    const p = this.find(id); if (p.from.kind !== 'github') throw new EditError('Only plugins from GitHub can be updated this way.')
    const s = await this.stage({ link: p.from.url }); if (s.manifest.id !== p.id) throw new EditError('There is a different plugin at that link now, so it was not updated.')
    const { granted, on } = this.#kept[p.id], more = ungranted(s.manifest, granted), { files } = this.#staged.get(s.token)!
    // More access than before is asked about first.
    if (more.length) return { ask: { ...s, asks: more } }
    this.#staged.delete(s.token); await this.#install(files, s, granted, on); return { done: s.manifest.version }
  }

  /** Runs something in a plugin's own code, wherever that is. */
  async run(id: unknown, kind: string, name: string, input: unknown, source: 'you' | 'claude' = 'you'): Promise<unknown> {
    const p = this.#live(id), m = p.manifest
    if (!['tools', 'commands', 'calls'].includes(kind)) throw new EditError('That can\'t be run.')
    const x = kind === 'tools' ? m.tools.find(t => t.id === name) : kind === 'commands' ? m.commands.find(c => c.id === name) : undefined
    if (kind !== 'calls' && !x) throw new EditError(`The plugin has no "${name}".`)
    if (source === 'claude') this.#helping.set(p.id, (this.#helping.get(p.id) ?? 0) + 1)
    try {
      if ((x ? placeOf(m, x) : m.background ? 'background' : 'script') === 'script') return await this.#editor.window(p.id, kind, name, input)
      let b = this.#running.get(p.id)
      if (!b || b.over) this.#running.set(p.id, b = new Background(p.id, p.rev, path.resolve(this.folder(p.id), m.background!), (what, args) => this.ask(p.id, what, args, true), e => void this.problem(p.id, e, false).catch(() => {})))
      return await b.call(kind, name, input)
    } catch (e) { throw e instanceof EditError ? e : new EditError(`${m.name}: ${(e as Error).message}`) }
    finally { if (source === 'claude') this.#helping.set(p.id, this.#helping.get(p.id)! - 1) }
  }
  /** Plugins that are working for an assistant right now. What they change counts as the assistant's, so one undo takes it back. */
  #helping = new Map<string, number>()
  tools() { return this.list.filter(works).flatMap(p => p.manifest.tools.map(t => ({ name: toolName(p.id, t.id), title: t.name, about: `${t.about} (from the plugin ${p.manifest.name})`, input: t.input, changes: t.changes, plugin: p.id, id: t.id }))) }
  async tool(name: string, input: Record<string, unknown>) {
    const t = this.tools().find(t => t.name === name); if (!t) throw new EditError('That tool belongs to a plugin that is turned off or gone.')
    const given = { ...input, ...fill(t.input.filter(f => f.kind !== 'any' && (f.key in input || !f.optional)), input) }
    const v = await this.run(t.plugin, 'tools', t.id, given, 'claude'); return typeof v === 'string' ? v.slice(0, 60000) : (JSON.stringify(v ?? 'Done.') ?? 'Done.').slice(0, 60000)
  }
  /** What a layer or effect made by a plugin needs before it can be added by name. */
  dress(edits: Edit[], stage: { width: number; height: number }): Edit[] {
    const known = (use: unknown, kind: string) => { const f = visualOf(this.list, String(use)); if (f?.kind !== kind) throw new EditError(`There is no plugin ${kind} "${String(use)}" turned on. ${this.list.filter(works).flatMap(p => (kind === 'layer' ? p.manifest.layers : p.manifest.effects).map(v => `${p.id}/${v.id}`)).join(', ') || 'The user can add plugins in Settings > Plugins.'}`); return f.visual }
    return edits.map(e => {
      const v = e as { op?: string; layer?: Record<string, unknown>; patch?: Record<string, unknown> }, to = v.op === 'add_layer' ? v.layer : v.op === 'update_layer' ? v.patch : undefined
      if (!to || typeof to !== 'object') return e
      if (Array.isArray(to.filters)) for (const f of to.filters) known((f as { use?: unknown })?.use, 'effect')
      if (v.op !== 'add_layer' || to.type !== 'plugin') return e
      const l = known(to.use, 'layer') as Manifest['layers'][number]
      return { ...e, layer: { name: l.name, duration: l.duration, x: stage.width / 2, y: stage.height / 2, w: l.full ? stage.width : l.width, h: l.full ? stage.height : l.height, ...(l.full ? { space: 'screen' } : {}), ...to } } as Edit
    })
  }

  /** Everything plugin code may ask for. `background` code can also reach the window through here. */
  async ask(id: string, what: string, args: unknown[], background = false): Promise<unknown> {
    const p = this.#live(id), m = p.manifest, need = (ok: boolean, name: string) => { if (!ok) throw new EditError(`This needs ${name} under access in plugin.json.`) }
    const source = this.#helping.get(id) ? 'claude' : 'you', object = (v: unknown) => v && typeof v === 'object' ? v as Record<string, unknown> : {}
    switch (what) {
      case 'project': need(reads(m), '"project": true'); return this.#editor.project()
      case 'edit': { need(m.access.edit, '"edit": true'); const list = args[0]; if (!Array.isArray(list) || list.length > 5000) throw new EditError('edit takes a list of edits.'); this.#editor.edit(this.dress(list as Edit[], this.#size()), `${m.name}: ${String(args[1] ?? 'Edit').slice(0, 80)}`, source); return true }
      case 'frame': need(reads(m), '"project": true'); return this.#editor.frame(Number(args[0]) || 0, Math.min(1920, Math.max(64, Number(args[1]) || 960)))
      case 'exportVideo': need(m.access.save, '"save": true'); return this.#editor.exportVideo(object(args[0]))
      case 'saveFile': {
        need(m.access.save, '"save": true'); const d = args[1], b64 = object(d).base64, data = typeof d === 'string' ? Buffer.from(d) : typeof b64 === 'string' ? Buffer.from(b64, 'base64') : ArrayBuffer.isView(d) ? Buffer.from(d.buffer, d.byteOffset, d.byteLength) : d instanceof ArrayBuffer ? Buffer.from(d) : null
        if (!data || data.length > 500 * MB) throw new EditError('saveFile takes a file name and its contents.')
        await this.#editor.exportsReady(); const full = safeName(path.basename(String(args[0] ?? '')), 'file'), ext = path.extname(full), stem = full.slice(0, full.length - ext.length)
        // Programs can't be put there, where someone may open them by mistake.
        if (/^\.(app|bat|cmd|com|command|cpl|dll|dmg|exe|hta|jar|js|jse|lnk|msi|pif|pkg|ps1|reg|scr|sh|vbs|vbe|workflow|wsf|url|webloc|terminal|scpt|desktop)$/i.test(ext)) throw new EditError(`Plugins can't save ${ext} files.`)
        for (let n = 1; ; n++) { const name = `${stem}${n > 1 ? ` ${n}` : ''}${ext}`; try { await writeFile(path.join(EXPORTS, name), data, { flag: 'wx' }); return name } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n > 999) throw e } }
      }
      case 'importFile': { need(m.access.edit, '"edit": true'); const d = args[1]; const data = typeof d === 'string' ? Buffer.from(d) : ArrayBuffer.isView(d) ? Buffer.from(d.buffer, d.byteOffset, d.byteLength) : d instanceof ArrayBuffer ? Buffer.from(d) : null; if (!data) throw new EditError('importFile takes a file name and its contents.'); return this.#editor.importFile(safeName(String(args[0] ?? '')), data) }
      case 'asset': { const f = String(args[0]).includes('..') ? null : await this.file(id, `assets/${String(args[0])}`); if (!f) throw new EditError(`The plugin has no file "${String(args[0])}" in its assets folder.`); return readFile(path.join(f.dir, f.name)) }
      case 'fetch': return visit(m, String(args[0]), object(args[1]))
      case 'storeGet': return (await this.#data(id))[String(args[0])] ?? null
      case 'storeSet': {
        const key = String(args[0]).slice(0, 200); return this.#storing = this.#storing.catch(() => {}).then(async () => {
          const all = await this.#data(id); if (args[1] === null || args[1] === undefined) delete all[key]; else all[key] = args[1]
          const text = JSON.stringify(all); if (text.length > 5 * MB) throw new EditError('A plugin can keep up to 5 MB.')
          await mkdir(DATA_DIR, { recursive: true }); const f = path.join(DATA_DIR, `${id}.json`), tmp = `${f}.${randomUUID().slice(0, 6)}`; await writeFile(tmp, text); await rename(tmp, f); return true
        })
      }
      case 'call': if (m.background) return this.run(id, 'calls', String(args[0]), args[1], source); break
    }
    if (background) return this.#editor.window(id, 'host', what, args)
    throw new EditError(`Plugins can't use "${what}".`)
  }
  #size() { return (this.#editor.project() as { settings: { width: number; height: number } }).settings }
  #storing: Promise<unknown> = Promise.resolve()
  async #data(id: string) { try { const v = JSON.parse(await readFile(path.join(DATA_DIR, `${id}.json`), 'utf8')); return Object.assign(Object.create(null), v) as Record<string, unknown> } catch { return Object.create(null) as Record<string, unknown> } }
  close() { for (const b of this.#running.values()) b.stop(); for (const { w } of this.#watching.values()) w.close() }
}

/** The program that runs a plugin's background code. It starts when it is first needed. */
class Background {
  readonly rev: number
  over = false
  #child: ChildProcess
  #count = 0
  #waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>()
  #ready: Promise<void>
  #give: (e: Error) => void = () => {}
  constructor(id: string, rev: number, file: string, ask: (what: string, args: unknown[]) => Promise<unknown>, problem: (text: string) => void) {
    this.rev = rev
    // It gets the usual surroundings of a program, but none of Cuelight's own, and no keys.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CUELIGHT|CLAUDE|ANTHROPIC|OPENAI|CODEX|ELEVENLABS)|TOKEN|SECRET|API_?KEY|PASSWORD/i.test(k)))
    const c = this.#child = fork(script('plugin-host'), [], { cwd: path.dirname(file), env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], serialization: 'advanced', windowsHide: true, execArgv: [] })
    let last = '', begun = false, told = false
    for (const s of [c.stdout!, c.stderr!]) s.on('data', d => { last = (last + d).slice(-1500); console.log(`[${id}] ${String(d).trimEnd()}`) })
    this.#ready = new Promise((ok, no) => {
      this.#give = no
      c.on('message', (m: { ready?: true; broken?: string; done?: number; ask?: number; what?: string; args?: unknown[]; value?: unknown; error?: string }) => {
        if (m.ready) { begun = true; return ok() }
        if (m.broken) { told = true; problem(m.broken); return no(new Error(m.broken.split('\n')[0])) }
        if (m.done) { const w = this.#waiting.get(m.done); this.#waiting.delete(m.done); if (w) { if (m.error !== undefined) w.no(new Error(m.error)); else w.ok(m.value) } return }
        if (m.ask) void ask(String(m.what), Array.isArray(m.args) ? m.args : []).then(value => this.#say({ answer: m.ask, value }), e => this.#say({ answer: m.ask, error: String(e?.message ?? e) }))
      })
      const end = (why: string) => { if (this.over) return; this.over = true; const e = new Error(why); no(e); for (const w of this.#waiting.values()) w.no(e); this.#waiting.clear(); if (begun && !told) problem(why) }
      c.on('error', e => end(e.message)); c.on('exit', () => end(`Its background program stopped.${last ? ` ${last.trim().split('\n').slice(-3).join(' ')}` : ''}`))
    })
    this.#ready.catch(() => {}); this.#say({ start: file })
    const late = setTimeout(() => { if (!begun && !this.over) { problem('Its background program did not start.'); this.stop('Its background program did not start.') } }, 60e3); late.unref()
    void this.#ready.catch(() => {}).then(() => clearTimeout(late))
  }
  #say(m: object) { if (this.#child.connected) try { this.#child.send(m) } catch { /* it has just stopped */ } }
  async call(kind: string, name: string, input: unknown) {
    await this.#ready; if (this.over) throw new Error('The plugin was stopped.')
    const n = ++this.#count
    return new Promise<unknown>((ok, no) => {
      const timer = setTimeout(() => { this.#waiting.delete(n); no(new Error('It took too long to answer.')) }, 30 * 60e3)
      this.#waiting.set(n, { ok: v => { clearTimeout(timer); ok(v) }, no: e => { clearTimeout(timer); no(e) } }); this.#say({ call: n, kind, name, input })
    })
  }
  stop(why = 'The plugin was stopped.') { if (this.over) return; this.over = true; const e = new Error(why); this.#give(e); for (const w of this.#waiting.values()) w.no(e); this.#waiting.clear(); const c = this.#child; if (c.connected) c.disconnect(); setTimeout(() => { if (c.exitCode === null) c.kill('SIGKILL') }, 1500).unref() }
}

async function download(url: string, most: number, what: string): Promise<Buffer> {
  const r = await fetch(url, { signal: AbortSignal.timeout(120e3), headers: { 'User-Agent': 'Cuelight' } }).catch(() => { throw new EditError(`${what} could not be reached. Check your internet connection.`) })
  if (r.status === 404) throw new EditError('Nothing was found at that link. The plugin may have moved, or its repository may be private.')
  if (!r.ok || !r.body) throw new EditError(`${what} answered with an error (${r.status}). Try again in a moment.`)
  return gather(r.body, most)
}
async function gather(body: ReadableStream<Uint8Array>, most: number) { const parts: Uint8Array[] = []; let n = 0; for await (const d of body) { n += d.length; if (n > most) throw new EditError(`That is larger than ${Math.round(most / MB)} MB, which is too large.`); parts.push(d) } return Buffer.concat(parts) }

const own = (host: string) => /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[?::1?\]?|.*\.localhost)$/i.test(host)
/** An address on this computer or the home network, where a website has no business. */
const inside = (ip: string) => /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1?$|f[cd]|fe[89ab])/i.test(ip.replace(/^::ffff:(?=\d+\.)/i, ''))
export function allowed(m: Manifest, url: URL) {
  const names = m.access.websites.map(w => w.toLowerCase()), host = url.host.toLowerCase(), name = url.hostname.toLowerCase(), local = own(name)
  if (!names.some(w => w === host || w === name && !url.port || w.startsWith('*.') && name.endsWith(w.slice(1)) && !url.port)) return `This plugin may not use ${host}. Name it under access.websites in plugin.json.`
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return 'Only links that start with https:// can be used.'
  // Cuelight itself answers on this port, and plugins have to ask for things the proper way.
  if (local && Number(url.port || 80) === PORT) return 'Plugins can\'t talk to Cuelight that way.'
  return ''
}
/** Fetches from a website the person agreed to. Being sent on to another site counts as using that one. */
async function visit(m: Manifest, link: string, o: Record<string, unknown>) {
  let url: URL, method = String(o.method ?? 'GET').toUpperCase(), body = o.body
  try { url = new URL(link) } catch { throw new EditError('That is not a link.') }
  if (body !== undefined && typeof body !== 'string' && !ArrayBuffer.isView(body) && !(body instanceof ArrayBuffer)) throw new EditError('The body has to be text or bytes.')
  const headers = Object.fromEntries(Object.entries(o.headers && typeof o.headers === 'object' ? o.headers : {}).filter(([k]) => !/^(host|origin|referer|connection|content-length)$/i.test(k)).map(([k, v]) => [k, String(v)]))
  for (let hops = 0; hops < 6; hops++) {
    const no = allowed(m, url); if (no) throw new EditError(no)
    if (!own(url.hostname) && !m.access.websites.includes(url.host) || !own(url.hostname) && !/^[\d.]+$/.test(url.hostname)) { const at = await dns.lookup(url.hostname, { all: true }).catch(() => { throw new EditError(`${url.host} could not be found.`) }); if (at.some(a => inside(a.address))) throw new EditError(`${url.host} points at this computer or your home network, so it was refused.`) }
    const r = await fetch(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body as BodyInit, redirect: 'manual', signal: AbortSignal.timeout(120e3) }).catch(e => { throw new EditError(`${url.host} could not be reached: ${(e.cause ?? e).message}`) }), to = r.headers.get('location')
    if (r.status >= 300 && r.status < 400 && to) { const next = new URL(to, url); if (next.host !== url.host) for (const k of Object.keys(headers)) if (/^(authorization|cookie|x-api-key)$/i.test(k)) delete headers[k]; url = next; if (r.status === 303 || method === 'POST' && r.status < 303) { method = 'GET'; body = undefined } continue }
    return { status: r.status, headers: Object.fromEntries(r.headers), data: (r.body ? await gather(r.body, 60 * MB) : Buffer.alloc(0)).toString('base64') }
  }
  throw new EditError('That link leads round in circles.')
}
