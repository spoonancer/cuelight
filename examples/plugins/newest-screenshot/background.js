// Background code is a Node program on the person's own computer. It can do anything, so people are warned about it.
// Only use it for what the other files can't do, such as finding a file here.
import { readdir, readFile, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const FOLDERS = ['Desktop', 'Pictures/Screenshots', 'OneDrive/Pictures/Screenshots', 'OneDrive/Desktop'].map(f => path.join(os.homedir(), f))
const LOOKS_LIKE = /^(screenshot|screen shot|cleanshot|snip).*\.(png|jpe?g)$/i

export const commands = {
  async add({ time }, cuelight) {
    const found = []
    for (const dir of FOLDERS) for (const name of await readdir(dir).catch(() => [])) if (LOOKS_LIKE.test(name)) { const file = path.join(dir, name), s = await stat(file).catch(() => null); if (s) found.push({ name, file, at: s.mtimeMs }) }
    const newest = found.sort((a, b) => b.at - a.at)[0]
    if (!newest) return 'No screenshot was found on your desktop or in your pictures.'
    const picture = await cuelight.importFile(newest.name, await readFile(newest.file)), { settings } = await cuelight.project()
    const k = Math.min(settings.width * 0.7 / picture.width, settings.height * 0.7 / picture.height)
    await cuelight.edit([{ op: 'add_layer', layer: { type: 'image', name: 'Screenshot', assetId: picture.id, start: time, duration: 4, x: settings.width / 2, y: settings.height / 2, w: Math.round(picture.width * k), h: Math.round(picture.height * k) } }], 'Add screenshot')
    return `Added ${newest.name}.`
  },
}
