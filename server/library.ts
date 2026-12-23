import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { EditError } from '../shared/edits.ts'
import type { SavedSound } from '../shared/sound.ts'
import { SETTINGS } from './paths.ts'

export const SOUNDS = path.join(path.dirname(SETTINGS), 'sounds')
const LIST = path.join(SOUNDS, 'library.json')

/** Sounds kept outside any project, so one that was paid for once can be used in every video. */
export class Library {
  list: SavedSound[] = []
  #saving: Promise<unknown> = Promise.resolve()
  async load() {
    const text = await readFile(LIST, 'utf8').catch(() => '')
    if (!text) return
    let all: SavedSound[]
    try { all = JSON.parse(text).sounds; if (!Array.isArray(all)) throw new Error() }
    // A damaged list is put aside rather than written over.
    catch { await rename(LIST, `${LIST}.${Date.now()}.damaged`).catch(() => {}); return }
    const there = await Promise.all(all.map(s => typeof s?.file === 'string' && path.basename(s.file) === s.file && typeof s.id === 'string' && typeof s.text === 'string' && typeof s.name === 'string' && stat(path.join(SOUNDS, s.file)).then(f => f.isFile(), () => false)))
    this.list = all.filter((_, i) => there[i])
  }
  #save() {
    return this.#saving = this.#saving.catch(() => {}).then(async () => {
      const tmp = `${LIST}.tmp`
      await writeFile(tmp, JSON.stringify({ sounds: this.list }, null, 2)); await rename(tmp, LIST)
    })
  }
  file(s: SavedSound) { return path.join(SOUNDS, s.file) }
  find(id: unknown) { const s = this.list.find(s => s.id === id); if (!s) throw new EditError('That sound is no longer in the library.'); return s }
  /** Adds a copy of the file, newest first. */
  async keep(from: string, about: Omit<SavedSound, 'id' | 'file' | 'made'>) {
    await mkdir(SOUNDS, { recursive: true })
    const id = `lib-${randomUUID().slice(0, 8)}`, s: SavedSound = { ...about, id, file: id + path.extname(from).toLowerCase(), made: new Date().toISOString() }
    await copyFile(from, this.file(s))
    this.list = [s, ...this.list]
    try { await this.#save() } catch (e) { this.list = this.list.filter(x => x !== s); await rm(this.file(s), { force: true }); throw e }
    return s
  }
  /** Projects using it have a copy of their own, so they keep it. */
  async remove(id: unknown) {
    const s = this.find(id)
    this.list = this.list.filter(x => x !== s)
    await this.#save(); await rm(this.file(s), { force: true }).catch(() => {})
  }
}
