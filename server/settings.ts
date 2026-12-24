import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { appSettingsSchema, type AppSettings } from '../shared/settings.ts'
import { SETTINGS } from './paths.ts'

let file: Record<string, unknown> = {}, saving: Promise<void> = Promise.resolve()
export let app: AppSettings = appSettingsSchema.parse({})
export const section = (name: string) => file[name]

export async function loadSettings() {
  try { const f = JSON.parse(await readFile(SETTINGS, 'utf8')); if (f && typeof f === 'object' && !Array.isArray(f)) file = f } catch { /* first run */ }
  const saved = typeof file.app === 'object' && file.app && !Array.isArray(file.app) ? file.app as Record<string, unknown> : {}
  // 4K used to be a shape of its own.
  app = appSettingsSchema.parse(saved.size === '3840x2160' ? { ...saved, size: '1920x1080', quality: 2160 } : saved)
}
export function saveSection(patch: Record<string, unknown>) {
  file = { ...file, ...patch }
  return saving = saving.catch(() => {}).then(async () => {
    await mkdir(path.dirname(SETTINGS), { recursive: true })
    const tmp = `${SETTINGS}.${randomUUID().slice(0, 8)}.tmp`
    await writeFile(tmp, JSON.stringify(file, null, 2)); 
    // Something like a virus scanner can hold the file for a moment. If it stays that way, whoever asked hears about it.
    for (let n = 0; ; n++) try { await rename(tmp, SETTINGS); break } catch (e) { if (n >= 4) { await rm(tmp, { force: true }).catch(() => {}); throw e } await new Promise(r => setTimeout(r, 100)) }
  })
}
export function saveApp(patch: object) { app = appSettingsSchema.parse({ ...app, ...patch }); return saveSection({ app }) }
export const settingsSaved = () => saving.catch(() => {})
