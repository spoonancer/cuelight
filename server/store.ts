import { createHash, randomUUID } from 'node:crypto'
import { constants, mkdirSync, renameSync } from 'node:fs'
import { copyFile, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { applyEdits, EditError, formatOf, newProject, parseProject } from '../shared/edits.ts'
import { FORMAT, type Asset, type Project } from '../shared/schema.ts'
import { FROM_HDR, guess, probe, run } from './ffmpeg.ts'
import { parseCube } from '../shared/fx.ts'
import { readModel } from './model.ts'
import { tidied } from './tidy.ts'
import { folderOf, freeName, projectDir, PROJECTS, safeName, setFolder, setProjectFolders } from './paths.ts'

export type Source = 'you' | 'claude'
export type LogEntry = { id: number; label: string; source: Source; group?: string }
type Step = { project: Project; entry: LogEntry }

const ID = /^[\w-]{1,64}$/
const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg'])
const AUDIO = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.aif', '.aiff', '.wma', '.caf'])
const VIDEO = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'])
/** Color tables and 3D models. Only read as text or checked, never converted. */
const OTHER = { '.cube': 'lut', '.glb': 'model' } as Record<string, 'lut' | 'model'>
export const isMedia = (name: string) => { const e = path.extname(name).toLowerCase(); return IMAGES.has(e) || AUDIO.has(e) || VIDEO.has(e) || e in OTHER }

/** Writes to a temporary file first, so a crash never leaves half a project. Windows can briefly lock files, so it retries. */
async function writeSafely(file: string, data: string) {
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`
  await writeFile(tmp, data)
  for (let i = 0; ; i++) {
    try { return await rename(tmp, file) }
    catch (e) { if (i >= 8) { await rm(tmp, { force: true }); throw e } await new Promise(r => setTimeout(r, 40 * (i + 1))) }
  }
}

export class Store {
  project!: Project
  revision = 0
  #past: Step[] = []
  #future: Step[] = []
  #n = 0
  #saving: Promise<void> = Promise.resolve()
  saveError = ''
  /** Set while projects are being moved, when nothing may change. */
  locked = false
  #importing = 0
  /** Names the reply the assistant is giving, so everything it changes can be undone together. */
  group = ''
  get importing() { return this.#importing > 0 }
  onChange: () => void = () => {}

  dir(id = this.project.id) { return projectDir(id) }
  #using = 0
  /** Set by whoever else needs the files to stay where they are, such as an export. */
  held: () => boolean = () => false
  /** Keeps project folders where they are while something reads or writes in them. */
  async using<T>(job: () => Promise<T>): Promise<T> {
    this.#using++
    try { return await job() } finally { if (!--this.#using && this.#late.size) this.tidy() }
  }
  /** Projects whose folder still has to get its new name. */
  #late = new Set<string>()
  #retry: NodeJS.Timeout | undefined
  /** Gives folders the name of their project. It waits its turn after saving, and for anything that is using the files. */
  tidy(...ids: string[]) {
    for (const id of ids) this.#late.add(id)
    this.#saving = this.#saving.then(async () => {
      if (!this.#late.size) return
      const all = await this.list()
      for (const id of [...this.#late]) {
        if (this.#using || this.locked || this.held()) return
        const p = all.find(p => p.id === id)
        this.#late.delete(id)
        if (!p || p.newer) continue
        const from = folderOf(id), to = freeName(PROJECTS, id === this.project?.id ? this.project.settings.name : p.name, from)
        if (from === to) continue
        // In one go, so nothing can ask for the folder between the two.
        try { renameSync(path.join(PROJECTS, from), path.join(PROJECTS, to)); setFolder(id, to); this.#moves++; this.#sounds.clear() }
        catch { this.#late.add(id) } // Windows refuses while a file in it is open
      }
      clearTimeout(this.#retry)
      if (this.#late.size) { this.#retry = setTimeout(() => this.tidy(), 2000); this.#retry.unref() }
    }).catch(e => { console.warn(`Project folders were not renamed: ${e.message}`) })
  }
  async tidyAll() { this.tidy(...(await this.list()).map(p => p.id)); await this.#saving }
  /** Counts renamed folders, so a list made meanwhile is made again. */
  #moves = 0
  state() {
    return { project: this.project, revision: this.revision, canUndo: this.#past.length > 0, canRedo: this.#future.length > 0, log: this.#past.slice(-40).map(s => s.entry), saveError: this.saveError }
  }

  async list(): Promise<{ folder: string; id: string; newer: boolean; name: string; duration: number; width: number; height: number; modified: number }[]> {
    const moves = this.#moves, root = PROJECTS
    await mkdir(PROJECTS, { recursive: true })
    const found = await Promise.all((await readdir(PROJECTS, { withFileTypes: true })).filter(d => d.isDirectory()).map(async d => {
      const file = path.join(PROJECTS, d.name, 'project.json')
      try {
        const [text, info] = await Promise.all([readFile(file, 'utf8'), stat(file)])
        const p = JSON.parse(text), s = p.settings
        return { folder: d.name, id: String(p.id), newer: formatOf(p) > FORMAT, name: String(s.name), duration: Number(s.duration), width: Number(s.width), height: Number(s.height), modified: info.mtimeMs }
      } catch { return null }
    }))
    if (moves !== this.#moves || root !== PROJECTS) return this.list()
    // A folder copied by hand holds the same id twice. The one already known keeps it, and the other gets its own.
    const all = found.filter(x => x !== null), known = (p: { id: string; folder: string }) => folderOf(p.id) === p.folder ? 0 : 1, ids = new Map<string, string>()
    for (const p of all.sort((a, b) => known(a) - known(b) || (a.folder < b.folder ? -1 : 1))) {
      if (!ID.test(p.id) || ids.has(p.id)) p.id = `${p.id.replace(/[^\w-]/g, '').slice(0, 50) || 'project'}-${createHash('sha256').update(p.folder).digest('hex').slice(0, 6)}`
      ids.set(p.id, p.folder)
    }
    setProjectFolders(ids)
    return all.sort((a, b) => b.modified - a.modified)
  }
  async read(id: string): Promise<Project> {
    if (!ID.test(id)) throw new EditError('That is not a project id.')
    let text: string
    const get = () => readFile(path.join(this.dir(id), 'project.json'), 'utf8')
    // It may have been moved or renamed by hand since the last look.
    try { text = await get().catch(async () => { await this.list(); return get() }) } catch { throw new EditError(`There is no project "${id}".`) }
    return { ...parseProject(JSON.parse(text)), id }
  }
  /** Before an older project is saved in the current format, the file is kept as it was. */
  async #keep(id: string) {
    const file = path.join(this.dir(id), 'project.json'), v = formatOf(JSON.parse(await readFile(file, 'utf8')))
    if (v > 0 && v < FORMAT) await copyFile(file, path.join(this.dir(id), `project.v${v}.json`), constants.COPYFILE_EXCL).catch(e => { if (e.code !== 'EEXIST') throw e })
  }
  async rename(id: string, name: string) {
    if (id === this.project.id) return this.edit([{ op: 'set_project', patch: { name } }], 'Rename project', 'you')
    const p = await this.read(id)
    await this.#keep(id)
    await writeSafely(path.join(this.dir(id), 'project.json'), JSON.stringify(applyEdits(p, [{ op: 'set_project', patch: { name } }]), null, 1))
    this.tidy(id); await this.#saving
  }
  duplicate(id: string) { return this.using(() => this.#duplicate(id)) }
  async #duplicate(id: string) {
    await this.#saving
    const p = id === this.project.id ? this.project : await this.read(id), copy = `${id.replace(/-[0-9a-f]{6}$/, '').slice(0, 50)}-${randomUUID().slice(0, 6)}`
    this.#claim(copy, `${p.settings.name} copy`)
    await cp(path.join(this.dir(id), 'assets'), path.join(this.dir(copy), 'assets'), { recursive: true }).catch(async e => { if (e.code !== 'ENOENT') { await rm(this.dir(copy), { recursive: true, force: true }); throw new EditError(`The project could not be copied: ${e.message}`) } await mkdir(path.join(this.dir(copy), 'assets'), { recursive: true }) })
    await writeSafely(path.join(this.dir(copy), 'project.json'), JSON.stringify({ ...p, id: copy, settings: { ...p.settings, name: `${p.settings.name} copy`.slice(0, 120) } }, null, 1))
    return copy
  }
  /** Makes a new project's folder, so nothing else can take the name. */
  #claim(id: string, name: string) { mkdirSync(PROJECTS, { recursive: true }); const f = freeName(PROJECTS, name); mkdirSync(path.join(PROJECTS, f)); setFolder(id, f) }
  open(id: string) { return this.using(() => this.#open(id)) }
  async #open(id: string) {
    // The project may be the one that is open, with its last edit still on the way to the disk.
    await this.#saving
    const project = await this.read(id)
    await this.#keep(id)
    await this.close()
    this.#reset({ ...project, id })
  }
  async create(name: string, settings: object = {}) {
    const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project'
    const blank = newProject(`${slug}-${randomUUID().slice(0, 6)}`, name), p = parseProject({ ...blank, settings: { ...blank.settings, ...settings } })
    this.#claim(p.id, name)
    await mkdir(path.join(this.dir(p.id), 'assets'), { recursive: true })
    await this.close()
    this.#reset(p); this.#save(); await this.#saving
  }
  async openLatest() {
    for (const p of await this.list()) {
      try { return await this.open(p.id) } catch (e) { console.warn(`Skipped project ${p.id}: ${(e as Error).message}`) }
    }
    await this.create('My first video')
  }
  #reset(p: Project) { this.project = p; this.#past = []; this.#future = []; this.revision++; this.onChange() }
  #misnamed(p: Project) { const f = folderOf(p.id); return freeName(PROJECTS, p.settings.name, f) !== f }
  #save() {
    const p = this.project
    this.#saving = this.#saving.then(() => writeSafely(path.join(this.dir(p.id), 'project.json'), JSON.stringify(p, null, 1)))
      .then(() => { this.saveError = '' }, e => { this.saveError = `Could not save: ${e.message}`; this.onChange() })
    if (this.#misnamed(p)) this.tidy(p.id)
  }
  saved() { return this.#saving }
  /** Finishes saving, then removes the copies of deleted files. Until now undo could still bring them back. */
  close() { return this.using(() => this.#close()) }
  async #close() {
    await this.#saving
    if (!this.project || this.saveError) return
    const kept = new Set(this.project.assets.map(a => a.id)), dir = path.join(this.dir(), 'assets')
    const gone = new Set([...this.#past, ...this.#future].flatMap(s => s.project.assets).filter(a => !kept.has(a.id)).map(a => a.id))
    if (!gone.size) return
    for (const f of await readdir(dir).catch(() => [])) if (gone.has(f.split('.')[0])) await rm(path.join(dir, f), { force: true }).catch(() => {})
  }

  #free() { if (this.locked) throw new EditError('Projects are being moved. Try again in a moment.') }
  #commit(next: Project, label: string, source: Source) {
    this.#free()
    this.#past.push({ project: this.project, entry: { id: ++this.#n, label, source, ...(this.group && source === 'claude' ? { group: this.group } : {}) } })
    if (this.#past.length > 300) this.#past.shift()
    this.#future = []
    this.project = next; this.revision++
    this.#save(); this.onChange()
  }
  edit(edits: unknown[], label: string, source: Source) {
    if (!edits.length) return
    this.#commit(applyEdits(this.project, edits), label || 'Edit', source)
  }
  /** Takes back one step, or everything one reply of the assistant changed, unless only one is asked for. */
  undo(one = false) {
    this.#free()
    if (!this.#past.length) return null
    const { group } = this.#past.at(-1)!.entry
    let s: Step, steps = 0
    do { s = this.#past.pop()!; this.#future.push({ project: this.project, entry: s.entry }); this.project = s.project; steps++ } while (!one && group && this.#past.at(-1)?.entry.group === group)
    this.revision++; this.#save(); this.onChange()
    return { ...s.entry, steps }
  }
  redo(one = false) {
    this.#free()
    if (!this.#future.length) return null
    const { group } = this.#future.at(-1)!.entry
    let s: Step, steps = 0
    do { s = this.#future.pop()!; this.#past.push({ project: this.project, entry: s.entry }); this.project = s.project; steps++ } while (!one && group && this.#future.at(-1)?.entry.group === group)
    this.revision++; this.#save(); this.onChange()
    return { ...s.entry, steps }
  }

  /** Copies a file into the project, converting it to something both the browser and the exporter read well. */
  async importFile(file: string, name: string, library?: string): Promise<Asset> {
    this.#free(); this.#importing++
    try { return await this.using(() => this.#take(file, name, library)) } finally { this.#importing-- }
  }
  async #take(file: string, name: string, library?: string): Promise<Asset> {
    const ext = path.extname(name).toLowerCase(), project = this.project, dir = path.join(this.dir(), 'assets')
    if (!isMedia(name)) throw new EditError(`${ext || 'That file'} is not a supported format. Use a picture, sound or video, a .glb 3D model, or a .cube color table.`)
    await mkdir(dir, { recursive: true })
    if (OTHER[ext]) {
      const kind = OTHER[ext], id = `${kind}-${randomUUID().slice(0, 8)}`
      if ((await stat(file)).size > (kind === 'lut' ? 40e6 : 300e6)) throw new EditError(`"${name}" is too large.`)
      const data = await readFile(file)
      try { if (kind === 'lut') parseCube(data.toString('utf8')); else readModel(data) } catch (e) { throw new EditError(`"${name}": ${(e as Error).message}`) }
      await writeFile(path.join(dir, id + ext), data)
      const asset: Asset = { id, name, kind, file: id + ext }
      this.#add(project.id, [asset]); return asset
    }
    const id = `${IMAGES.has(ext) ? 'img' : AUDIO.has(ext) ? 'snd' : 'vid'}-${randomUUID().slice(0, 8)}`
    let asset: Asset
    if (IMAGES.has(ext)) {
      const im = await loadImage(await readFile(file)).catch(() => null)
      if (!im?.width) throw new EditError(`"${name}" could not be read as an image.`)
      if (ext === '.svg') {
        // Drawn once here, so an SVG looks the same on both computers and in the export.
        const k = Math.min(4, Math.max(1, 2400 / Math.max(im.width, im.height)))
        const c = createCanvas(Math.round(im.width * k), Math.round(im.height * k))
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height)
        await Promise.all([writeFile(path.join(dir, `${id}.png`), await c.encode('png')), copyFile(file, path.join(dir, `${id}.svg`))])
        asset = { id, name, kind: 'image', file: `${id}.png`, width: im.width, height: im.height }
      } else { await copyFile(file, path.join(dir, id + ext)); asset = { id, name, kind: 'image', file: id + ext, width: im.width, height: im.height } }
    } else {
      const info = await probe(file)
      // Voice recordings arrive as .webm with no picture in them.
      const isAudio = AUDIO.has(ext) || !info.hasVideo
      if (isAudio && !info.hasAudio) throw new EditError(`"${name}" has no sound or picture that can be read.`)
      const large = !isAudio && Math.max(info.width, info.height) > 1920, tone = [...guess(info), ...(info.hdr ? [FROM_HDR] : [])].map(f => f + ',').join('')
      // The rate given is an average. Unevenly filmed footage can average very little, and still have quick moments in it.
      const rate = (info.fps ?? 30) < 23 ? 30 : Math.min(60, info.fps ?? 30)
      const out = path.join(dir, isAudio ? `${id}.flac` : `${id}.mp4`)
      const r = await run(['-v', 'error', '-y', '-i', file, ...(isAudio
        ? ['-vn', '-ac', '2', '-ar', '48000', '-c:a', 'flac', '-sample_fmt', 's16']
        : ['-map', '0:v:0', '-map', '0:a:0?', '-vf', tone + "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:out_color_matrix=bt709:out_range=tv,format=yuv420p", '-fps_mode', 'cfr', '-r', String(rate), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', '15', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:a', 'aac', '-b:a', '224k', '-ar', '48000', '-movflags', '+faststart']), out])
      if (r.code !== 0) { await rm(out, { force: true }); throw new EditError(`"${name}" could not be converted. ${r.stderr.trim().split('\n').at(-1) ?? ''}`) }
      const done = await probe(out)
      asset = { id, name, kind: isAudio ? 'audio' : 'video', file: path.basename(out), duration: done.duration ?? info.duration ?? 1 }
      if (!isAudio) {
        const png = await run(['-i', out, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'])
        const im = await loadImage(png.stdout)
        Object.assign(asset, { width: im.width, height: im.height, hasAudio: done.hasAudio })
        await writeFile(path.join(dir, `${id}.poster.png`), png.stdout)
        if (large) asset.original = await this.#original(file, ext, dir, id, info.hdr)
      }
    }
    if (library) asset.library = library
    this.#add(project.id, [asset])
    return asset
  }
  /** Keeps footage that is larger than its editing copy exactly as it came, so 2K and 4K videos lose nothing. */
  async #original(file: string, ext: string, dir: string, id: string, hdr: boolean): Promise<Asset['original']> {
    // A browser's own recordings have no index, which makes jumping around in them slow and inexact. The picture itself is untouched.
    const web = ext === '.webm', name = `${id}.original${web ? '.mkv' : ext}`, to = path.join(dir, name)
    try {
      if (web) { const r = await run(['-v', 'error', '-y', '-i', file, '-map', '0:v:0', '-c', 'copy', to]); if (r.code !== 0) throw new Error(r.stderr) }
      else await copyFile(file, to, constants.COPYFILE_FICLONE)
      // Measured from a frame, since phones store upright video on its side.
      const png = await run(['-i', to, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-pix_fmt', 'rgb24', '-']), im = await loadImage(png.stdout)
      return { file: name, width: im.width, height: im.height, hdr }
    } catch (e) { for (const f of await readdir(dir).catch(() => [])) if (f.startsWith(id + '.')) await rm(path.join(dir, f), { force: true }); throw new EditError(`The full-quality original could not be kept, so it was not imported. ${(e as { code?: string }).code === 'ENOSPC' ? 'The disk is full.' : ''}`.trim()) }
  }
  #sounds = new Map<string, Promise<string>>()
  /** The sound of a video as a file of its own, made the first time it is needed. */
  soundOf(id: string, clean = 0) {
    const p = this.project, a = p.assets.find(a => a.id === id && (a.kind === 'video' && a.hasAudio || a.kind === 'audio' && clean > 0))
    if (!a) return Promise.resolve(null)
    const dir = path.join(this.dir(), 'assets'), part = clean ? `clean-${Math.round(clean * 100)}` : 'sound', file = path.join(dir, `${id}.${part}.flac`)
    let job = this.#sounds.get(file)
    if (!job) {
      job = this.using(async () => {
        if (await stat(file).then(() => true, () => false)) return file
        const tmp = path.join(dir, `${id}.${part}.part`), r = await run(['-v', 'error', '-y', '-i', path.join(dir, a.file), '-vn', ...(clean ? ['-af', tidied(clean).join(',')] : []), '-ac', '2', '-ar', '48000', '-c:a', 'flac', '-sample_fmt', 's16', '-f', 'flac', tmp])
        if (r.code !== 0) { await rm(tmp, { force: true }); throw new EditError('The sound of that video could not be read.') }
        await rename(tmp, file); return file
      })
      this.#sounds.set(file, job); job.catch(() => this.#sounds.delete(file))
    }
    return job
  }
  /** Copies files over from another project. The two stay separate, so deleting one later never affects the other. */
  async importFrom(id: string, ids: string[]): Promise<Asset[]> {
    this.#free(); this.#importing++
    try { return await this.using(async () => {
      const here = this.project.id, to = path.join(this.dir(), 'assets'), from = path.join(this.dir(id), 'assets')
      if (id === here) throw new EditError('Those files are already in this project.')
      const wanted = (await this.read(id)).assets.filter(a => ids.includes(a.id))
      if (!wanted.length) throw new EditError('Choose at least one file.')
      await mkdir(to, { recursive: true })
      const names = await readdir(from).catch(() => [] as string[]), made: Asset[] = [], copied: string[] = []
      try {
        for (const a of wanted) {
          const next = `${a.id.split('-')[0]}-${randomUUID().slice(0, 8)}`, own = names.filter(f => f.split('.')[0] === a.id), rename = (f: string) => next + f.slice(a.id.length)
          if (!own.includes(a.file)) throw new EditError(`"${a.name}" is missing from that project, so nothing was imported.`)
          for (const f of own) { copied.push(path.join(to, rename(f))); await copyFile(path.join(from, f), copied.at(-1)!) }
          made.push({ ...a, id: next, file: rename(a.file), ...(a.original ? { original: { ...a.original, file: rename(a.original.file) } } : {}) })
        }
        this.#add(here, made)
      } catch (e) { for (const f of copied) await rm(f, { force: true }).catch(() => {}); throw e }
      return made
    }) } finally { this.#importing-- }
  }
  /** Notes which sound in the library a file is a copy of, in every step of the history. */
  link(assetId: string, library: string) { this.note(assetId, { library }) }
  /** Adds something known about a file. Not a step of its own, so it joins every step of the history. */
  note(assetId: string, patch: Partial<Asset>) {
    const mark = (p: Project): Project => ({ ...p, assets: p.assets.map(a => a.id === assetId ? { ...a, ...patch } : a) })
    this.project = mark(this.project); this.#past = this.#past.map(s => ({ ...s, project: mark(s.project) })); this.#future = this.#future.map(s => ({ ...s, project: mark(s.project) }))
    this.revision++; this.#save(); this.onChange()
  }
  #add(id: string, assets: Asset[]) {
    if (this.project.id !== id) throw new EditError('Another project was opened during the import, so the file was not added.')
    // Importing is not a step of its own: the file joins every step of the history, so undo never loses it.
    const add = (p: Project): Project => ({ ...p, assets: [...p.assets, ...assets] })
    for (const s of [...this.#past, ...this.#future]) s.project = add(s.project)
    this.project = add(this.project)
    this.revision++; this.#save(); this.onChange()
  }
}
export { safeName }
