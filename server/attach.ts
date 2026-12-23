import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { EditError } from '../shared/edits.ts'
import type { Asset } from '../shared/schema.ts'
import { probe, run } from './ffmpeg.ts'
import { PORT } from './paths.ts'
import { isMedia, type Store } from './store.ts'

/** look: only shown to the assistant. use: also added to the project's files. */
export type Attached = { id: string; name: string; kind: 'image' | 'video' | 'audio' | 'text' | 'lut' | 'model'; width?: number; height?: number; seconds?: number; assetId?: string }
type Item = Attached & { file: string; seen: string[]; words?: string }
/** What goes with a message: words for the assistant, pictures for it to look at, and what the panel shows. */
export type Enclosed = { note: string; images: string[]; shown: Attached[] }
export const NOTHING: Enclosed = { note: '', images: [], shown: [] }

const TEXT = new Set(['.txt', '.md', '.srt', '.vtt', '.csv', '.json']), LONG = 60000, WIDE = 1280
const show = ({ file: _, seen: __, words: ___, ...a }: Item): Attached => a

/** Files given to the assistant. They are copies in a temporary folder, and are only added to the project if they are to be used in it. */
export class Attachments {
  #dir = path.join(os.tmpdir(), `cuelight-attached-${PORT}`)
  #items = new Map<string, Item>()
  #store: Store
  constructor(store: Store) { this.#store = store }
  async clear() { this.#items.clear(); await rm(this.#dir, { recursive: true, force: true }).catch(() => {}) }
  picture(id: string) { const i = this.#items.get(id); return i?.seen[0] ? { dir: this.#dir, name: path.basename(i.seen[0]) } : null }
  #find(id: unknown) { const i = this.#items.get(String(id)); if (!i) throw new EditError('An attached file is no longer here. Remove it and attach it again.'); return i }

  async add(from: Readable, name: string): Promise<Attached> {
    const ext = path.extname(name).toLowerCase(), id = `att-${randomUUID().slice(0, 8)}`, file = path.join(this.#dir, id + ext)
    if (!isMedia(name) && !TEXT.has(ext)) throw new EditError(`"${name}" can't be attached. Use a picture, video, sound or text file, a .cube color table or a .glb 3D model.`)
    await mkdir(this.#dir, { recursive: true })
    try {
      await pipeline(from, createWriteStream(file))
      const item: Item = TEXT.has(ext) ? { id, name, kind: 'text', file, seen: [], words: (await readFile(file, 'utf8')).replaceAll('\0', '') } : await this.#look(id, name, file)
      this.#items.set(id, item); return show(item)
    } catch (e) { await rm(file, { force: true }).catch(() => {}); throw e }
  }
  /** Something already in the project's files. */
  async fromProject(assetId: unknown): Promise<Attached> {
    const a = this.#store.project.assets.find(a => a.id === assetId)
    if (!a) throw new EditError('That file is no longer in the project.')
    await mkdir(this.#dir, { recursive: true })
    const id = `att-${randomUUID().slice(0, 8)}`, item = { ...await this.#store.using(() => this.#look(id, a.name, path.join(this.#store.dir(), 'assets', a.file))), assetId: a.id }
    this.#items.set(id, item); return show(item)
  }
  async #jpeg(data: Buffer | string, to: string) {
    const im = await loadImage(data), k = Math.min(1, WIDE / Math.max(im.width, im.height)), c = createCanvas(Math.max(1, Math.round(im.width * k)), Math.max(1, Math.round(im.height * k))), g = c.getContext('2d')
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height)
    await writeFile(to, await c.encode('jpeg', 86)); return { width: im.width, height: im.height }
  }
  async #look(id: string, name: string, file: string): Promise<Item> {
    const other = ({ '.cube': 'lut', '.glb': 'model' } as const)[path.extname(name).toLowerCase() as '.cube']
    if (other) return { id, name, kind: other, file, seen: [] }
    const picture = await loadImage(file).then(() => true, () => false)
    if (picture) { const to = path.join(this.#dir, `${id}.see.jpg`); return { id, name, kind: 'image', file, seen: [to], ...await this.#jpeg(file, to) } }
    const info = await probe(file)
    if (!info.hasVideo) { if (!info.hasAudio) throw new EditError(`"${name}" could not be read.`); return { id, name, kind: 'audio', file, seen: [], seconds: info.duration } }
    // The assistant can't watch a video, so it gets a few moments from it.
    const long = info.duration ?? 0, seen = (await Promise.all([0.08, 0.36, 0.64, 0.92].map(async (k, n) => {
      const r = await run(['-v', 'error', '-ss', (long * k).toFixed(3), '-i', file, '-frames:v', '1', '-vf', "scale='min(960,iw)':-2", '-f', 'image2pipe', '-c:v', 'png', '-']), to = path.join(this.#dir, `${id}.${n}.see.jpg`)
      return r.stdout.length ? this.#jpeg(r.stdout, to).then(() => to, () => null) : null
    }))).filter(f => f !== null)
    return { id, name, kind: 'video', file, seen, width: info.width, height: info.height, seconds: long }
  }
  /** Adds an attached file to the project, once. */
  async use(id: unknown): Promise<Asset> {
    const i = this.#find(id), there = this.#store.project.assets.find(a => a.id === i.assetId)
    if (there) return there
    if (i.kind === 'text') throw new EditError('A text file can\'t go on the timeline.')
    const a = await this.#store.importFile(i.file, i.name); i.assetId = a.id; return a
  }
  async enclose(list: { id: unknown; use: boolean }[]): Promise<Enclosed> {
    const lines: string[] = [], images: string[] = [], shown: Attached[] = []
    for (const { id, use } of list) {
      const i = this.#find(id), about = [i.kind, i.width && `${i.width}x${i.height}`, i.seconds && `${Math.round(i.seconds * 100) / 100}s`].filter(Boolean).join(', '), see = i.seen.length ? ` ${i.kind === 'video' ? `${i.seen.length} moments from it are` : 'It is'} shown as picture ${images.length + 1}${i.seen.length > 1 ? ` to ${images.length + i.seen.length}` : ''}.` : ''
      images.push(...i.seen)
      if (i.kind === 'text') lines.push(`- ${i.id} ${JSON.stringify(i.name)} (text${i.words!.length > LONG ? `, only the first ${LONG} characters` : ''}):\n${JSON.stringify(i.words!.slice(0, LONG))}`)
      // Nobody can look at a sound, so the only thing to do with one is use it.
      else if (use || i.kind === 'audio' || i.kind === 'lut' || i.kind === 'model' || i.assetId) { const a = await this.use(i.id); lines.push(`- ${i.id} ${JSON.stringify(i.name)} (${about}): USE IT IN THE VIDEO. It is in the project's files as asset ${JSON.stringify(a.id)}.${see}`) }
      else lines.push(`- ${i.id} ${JSON.stringify(i.name)} (${about}): ONLY LOOK AT IT.${see} It is not in the project.`)
      shown.push(show(i))
    }
    return { note: lines.length ? `<attachments>\n${lines.join('\n')}\n</attachments>\n\n` : '', images, shown }
  }
}
