import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const DEFAULTS = { projects: path.resolve(process.env.CUELIGHT_PROJECTS ?? path.join(ROOT, 'projects')), exports: path.resolve(process.env.CUELIGHT_EXPORTS ?? path.join(ROOT, 'exports')) }
export let PROJECTS = DEFAULTS.projects, EXPORTS = DEFAULTS.exports
/** The environment is changed too, because the exporter runs separately and reads it when it starts. */
export function setFolders(f: { projects?: string; exports?: string }) {
  PROJECTS = process.env.CUELIGHT_PROJECTS = f.projects ?? DEFAULTS.projects; EXPORTS = process.env.CUELIGHT_EXPORTS = f.exports ?? DEFAULTS.exports
}
/** Choices such as the voice to use. Never holds a key. */
export const SETTINGS = path.resolve(process.env.CUELIGHT_SETTINGS ?? path.join(path.dirname(DEFAULTS.projects), 'cuelight-settings.json'))
/** The installed app carries its own copy of the fonts; from source they come from node_modules. */
export const FONTS = existsSync(path.join(ROOT, 'fonts')) ? path.join(ROOT, 'fonts') : path.join(ROOT, 'node_modules')
/** Runs .ts files from source and .mjs files in the installed app. */
export const script = (name: string) => path.join(ROOT, 'server', name + path.extname(fileURLToPath(import.meta.url)))
export const PORT = Number(process.env.CUELIGHT_PORT ?? 4747)

/** A name that is safe as a file on both macOS and Windows. */
export function safeName(s: string, fallback = 'untitled') {
  const clean = s.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 80)
  return !clean || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(clean) ? fallback : clean
}
