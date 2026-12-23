import { randomUUID } from 'node:crypto'
import { access, constants, cp, mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { EditError } from '../shared/edits.ts'
import { DEFAULTS, EXPORTS, PROJECTS, setFolders } from './paths.ts'
import { saveSection, section } from './settings.ts'

export type Kind = 'projects' | 'exports'
/** Chosen folders that could not be found when the app started, such as ones on a drive that is not plugged in. */
let missing: Partial<Record<Kind, string>> = {}
const chosen = (): Partial<Record<Kind, string>> => { const f = section('folders'); return f && typeof f === 'object' ? f : {} }
const isDir = async (d: string) => !!(await stat(d).catch(() => null))?.isDirectory()

export async function loadFolders() {
  const c = chosen(), use: Partial<Record<Kind, string>> = {}
  missing = {}
  for (const k of ['projects', 'exports'] as const) { const d = c[k]; if (typeof d === 'string' && path.isAbsolute(d)) { if (await isDir(d)) use[k] = d; else missing[k] = d } }
  setFolders(use)
}
export const folderState = () => ({ projects: PROJECTS, exports: EXPORTS, custom: { projects: PROJECTS !== DEFAULTS.projects, exports: EXPORTS !== DEFAULTS.exports }, missing, picker: !!process.env.CUELIGHT_DESKTOP })
export type Folders = ReturnType<typeof folderState>

const inside = (child: string, parent: string) => { const r = path.relative(parent, child); return !!r && !r.startsWith('..') && !path.isAbsolute(r) }
/** Makes sure files can really be written there before anything is switched. */
export async function checkFolder(kind: Kind, wanted: unknown) {
  const d = wanted === null ? DEFAULTS[kind] : typeof wanted === 'string' ? wanted.trim() : ''
  if (!path.isAbsolute(d)) throw new EditError('Give the full path of a folder.')
  const dir = path.resolve(d), test = path.join(dir, `.cuelight-${randomUUID().slice(0, 8)}`)
  if (kind === 'projects' && inside(dir, PROJECTS)) throw new EditError('That folder is inside the current projects folder. Choose one outside it.')
  try { await mkdir(dir, { recursive: true }); await mkdir(test); await rm(test, { recursive: true }) } catch { throw new EditError(`Cuelight cannot save files in "${dir}". Choose another folder.`) }
  return dir
}
export async function useFolder(kind: Kind, dir: string) {
  const next = { ...chosen(), [kind]: dir === DEFAULTS[kind] ? undefined : dir }
  delete missing[kind]
  setFolders({ projects: PROJECTS, exports: EXPORTS, [kind]: dir }); await saveSection({ folders: next })
}
/** Moves whole folders. The original goes only once a complete copy is in place, and nothing is ever overwritten. */
export async function moveFolder(from: string, to: string) {
  if (await access(to, constants.F_OK).then(() => true, () => false)) throw new Error('There is already one with that name.')
  try { return await rename(from, to) } catch { /* another drive, or a file is open: copy instead */ }
  const part = `${to}.${randomUUID().slice(0, 6)}.part`
  try { await cp(from, part, { recursive: true, errorOnExist: true }); await rename(part, to) } catch (e) { await rm(part, { recursive: true, force: true }).catch(() => {}); throw e }
  await rm(from, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
}
