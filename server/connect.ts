/** Lets other AI apps use Cuelight's editing tools, by adding it to their own settings and keeping everything already there. */
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export type Entry = { command: string; args: string[]; env?: Record<string, string> }
export type AppRow = { id: string; name: string; found: boolean; added: boolean; file: string }

const win = process.platform === 'win32', mac = process.platform === 'darwin'
/** Tests point this at an empty folder, so they never touch anyone's real settings. */
const HOME = process.env.CUELIGHT_APPS_HOME ?? os.homedir(), TEST = !!process.env.CUELIGHT_APPS_HOME
const roaming = () => !TEST && process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming')
const support = () => win ? roaming() : mac ? path.join(HOME, 'Library', 'Application Support') : path.join(HOME, '.config')

async function claudeFiles(): Promise<string[]> {
  const NAME = 'claude_desktop_config.json'
  if (process.env.CUELIGHT_CLAUDE_CONFIG) return [process.env.CUELIGHT_CLAUDE_CONFIG]
  const usual = path.join(support(), 'Claude', NAME)
  if (!win) return [usual]
  // Packaged installs of the Windows app keep their settings in a private folder.
  const found: string[] = [], packages = path.join(!TEST && process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'Packages')
  for (const d of await readdir(packages).catch(() => [] as string[])) if (/^(Anthropic\.)?Claude_/i.test(d)) found.push(path.join(packages, d, 'LocalCache', 'Roaming', 'Claude', NAME))
  if (existsSync(path.dirname(usual)) || !found.length) found.push(usual)
  return found
}
type Known = { id: string; name: string; key: 'mcpServers' | 'servers'; files: () => Promise<string[]>; look: () => string[] }
const one = (...p: string[]) => { const f = path.join(HOME, ...p); return { files: async () => [f], look: () => [path.dirname(f)] } }
const APPS: Known[] = [
  { id: 'cursor', name: 'Cursor', key: 'mcpServers', ...one('.cursor', 'mcp.json') },
  { id: 'vscode', name: 'VS Code', key: 'servers', files: async () => [path.join(support(), 'Code', 'User', 'mcp.json')], look: () => [path.join(support(), 'Code', 'User')] },
  { id: 'windsurf', name: 'Windsurf', key: 'mcpServers', ...one('.codeium', 'windsurf', 'mcp_config.json') },
  { id: 'gemini', name: 'Gemini CLI', key: 'mcpServers', ...one('.gemini', 'settings.json') },
  { id: 'lmstudio', name: 'LM Studio', key: 'mcpServers', ...one('.lmstudio', 'mcp.json') },
  { id: 'claude', name: 'Claude desktop app', key: 'mcpServers', files: claudeFiles, look: () => [path.join(support(), 'Claude')] },
]
const read = async (file: string): Promise<Record<string, any>> => {
  if (!existsSync(file)) return {}
  const text = (await readFile(file, 'utf8')).replace(/^\uFEFF/, ''), v = text.trim() ? JSON.parse(text) : {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not settings')
  return v
}

export async function listApps(entry: Entry): Promise<AppRow[]> {
  return Promise.all(APPS.map(async a => {
    const files = await a.files(), found = files.some(f => existsSync(path.dirname(f))) || a.look().some(existsSync)
    const now = await Promise.all(files.map(f => read(f).then(c => c[a.key]?.cuelight, () => undefined)))
    // An older copy of Cuelight that has since moved doesn't count as connected.
    return { id: a.id, name: a.name, found, added: now.some(e => e?.command === entry.command && String(e?.args) === String(entry.args)), file: files[0] }
  }))
}
export async function connectApp(id: string, entry: Entry | null) {
  const a = APPS.find(a => a.id === id)
  if (!a) throw new Error('That app is not known.')
  const done: string[] = [], failed: string[] = []
  for (const file of await a.files()) {
    let config: Record<string, any>
    try { config = await read(file) } catch { failed.push(file); continue }
    if (!entry && !config[a.key]?.cuelight) continue
    // Only from before Cuelight was added, so adding it again doesn't replace the original.
    if (existsSync(file) && !config[a.key]?.cuelight) await copyFile(file, file + '.before-cuelight')
    await mkdir(path.dirname(file), { recursive: true })
    const { cuelight: _, ...rest } = config[a.key] ?? {}
    config[a.key] = entry ? { ...rest, cuelight: a.key === 'servers' ? { type: 'stdio', ...entry } : entry } : rest
    // Written beside it first, so a full disk can't leave the other app with half a file.
    await writeFile(file + '.cuelight-new', JSON.stringify(config, null, 2)); await rename(file + '.cuelight-new', file)
    done.push(file)
  }
  return { done, failed }
}
/** Homebrew's versioned path disappears on upgrade, so use its stable link instead. */
export function node() {
  const m = process.execPath.match(/^(.*)\/Cellar\/node[^/]*\//), link = m && path.join(m[1], 'bin', 'node')
  return link && existsSync(link) ? link : process.execPath
}
