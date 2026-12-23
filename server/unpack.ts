/** Reads and writes .tar.gz files, the form in which GitHub hands out folders and plugins are shared. */
import path from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { EditError } from '../shared/edits.ts'
import { readManifest, type Manifest } from '../shared/plugins.ts'

export const MB = 1e6, LARGEST = 40 * MB, MANY = 800

export type Entry = { name: string; data: Buffer }
const text = (b: Buffer, at: number, long: number) => { const s = b.subarray(at, at + long), end = s.indexOf(0); return s.subarray(0, end < 0 ? long : end).toString('utf8') }
/** Only plain files come out. Links and anything that points outside its own folder are refused or left out. */
export function untar(packed: Buffer, most = 150e6): Entry[] {
  let b: Buffer
  try { b = gunzipSync(packed, { maxOutputLength: most }) } catch (e) { throw new Error((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 'That file is too large to be a plugin.' : 'That file is not a plugin, or it was damaged on the way.') }
  const out: Entry[] = []
  let at = 0, longName = ''
  while (at + 512 <= b.length && b[at]) {
    const size = parseInt(text(b, at + 124, 12).trim() || '0', 8), kind = String.fromCharCode(b[at + 156] || 48), start = at + 512
    if (!Number.isInteger(size) || size < 0 || start + size > b.length) throw new Error('That file is damaged.')
    const data = b.subarray(start, start + size), prefix = text(b, at + 257, 5) === 'ustar' ? text(b, at + 345, 155) : ''
    let name = longName || (prefix ? `${prefix}/` : '') + text(b, at, 100)
    longName = ''
    if (kind === 'L') longName = text(data, 0, size)
    else if (kind === 'x') { const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8')); if (m) longName = m[1] }
    else if (kind === '0') {
      name = name.replace(/^(\.\/)+/, '')
      if (name.startsWith('/') || /^[a-z]:/i.test(name) || name.includes('\\') || name.split('/').includes('..') || /[\x00-\x1f]/.test(name)) throw new Error('That file tries to write outside its own folder, so it was refused.')
      out.push({ name, data })
    }
    at = start + Math.ceil(size / 512) * 512
  }
  return out
}
export function tar(files: Entry[]): Buffer {
  const parts: Buffer[] = []
  for (const f of files) {
    const h = Buffer.alloc(512), name = Buffer.from(f.name)
    if (name.length > 100) throw new Error(`The name ${f.name} is too long.`)
    name.copy(h); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116); h.write(`${f.data.length.toString(8).padStart(11, '0')}\0`, 124); h.write('00000000000\0', 136); h.write('        ', 148); h.write('0', 156); h.write('ustar\x0000', 257)
    h.write(`${h.reduce((a, v) => a + v, 0).toString(8).padStart(6, '0')}\0 `, 148)
    parts.push(h, f.data, Buffer.alloc((512 - f.data.length % 512) % 512))
  }
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]), { level: 9 })
}

/** Finds the one plugin among files, and gives them back named from its own folder. */
export function pluginIn(files: Entry[], folder = ''): { manifest: Manifest; files: Entry[] } {
  const inside = folder ? files.filter(f => f.name.startsWith(`${folder}/`)).map(f => ({ ...f, name: f.name.slice(folder.length + 1) })) : files
  const at = inside.filter(f => /(^|\/)plugin\.json$/.test(f.name) && !/(^|\/)(node_modules|\.git)\//.test(f.name)).sort((a, b) => a.name.split('/').length - b.name.split('/').length)
  if (!at.length) throw new EditError(folder ? `There is no plugin.json in the folder ${folder}.` : 'There is no plugin.json there, so it isn\'t a Cuelight plugin.')
  if (at.length > 1 && at[0].name !== 'plugin.json') throw new EditError(`There are several plugins there: ${at.slice(0, 8).map(f => path.posix.dirname(f.name)).join(', ')}. Open the folder of the one you want on GitHub and paste that link.`)
  const root = at[0].name.slice(0, -'plugin.json'.length), mine = inside.filter(f => f.name.startsWith(root)).map(f => ({ ...f, name: f.name.slice(root.length) })).filter(f => !/(^|\/)(\.git|\.DS_Store)(\/|$)/.test(f.name))
  const size = mine.reduce((n, f) => n + f.data.length, 0)
  if (size > LARGEST || mine.length > MANY) throw new EditError(`A plugin can be up to ${LARGEST / MB} MB and ${MANY} files. Leave out what it doesn't need, such as node_modules.`)
  const manifest = asked(() => readManifest(at[0].data.toString('utf8'))), names = new Set(mine.map(f => f.name))
  for (const f of filesOf(manifest)) if (!names.has(f)) throw new EditError(`plugin.json names the file ${f}, which isn't there.`)
  return { manifest, files: mine }
}
export const filesOf = (m: Manifest) => [m.visuals, m.script, m.background, ...m.panels.map(p => p.file)].filter(f => f !== undefined)
export function asked<T>(f: () => T): T { try { return f() } catch (e) { throw new EditError((e as Error).message) } }

