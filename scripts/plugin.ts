/** For people and assistants who make plugins: npm run plugin -- create | check | preview | pack <folder>. docs/PLUGINS.md explains it. */
import { createCanvas, GlobalFonts, loadImage, type Canvas } from '@napi-rs/canvas'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { painter } from '../shared/plugin-draw.js'
import { defaultOf, fill, wants, type Manifest, type Visual } from '../shared/plugins.ts'
import { MB, pluginIn, tar, type Entry } from '../server/unpack.ts'

const [what, given, ...rest] = process.argv.slice(2), root = path.resolve(process.env.INIT_CWD ?? process.cwd(), given ?? '')
const HELP = `Use it like this:
  npm run plugin -- create <folder>    Starts a new plugin
  npm run plugin -- check <folder>     Finds mistakes before others do
  npm run plugin -- preview <folder>   Draws what it adds into <folder>/preview, to look at
  npm run plugin -- pack <folder>      Makes one file of it, to send to someone`
const SKIP = /^(node_modules|preview|dist|\..*)$/
async function gather(dir: string, at = ''): Promise<Entry[]> {
  const out: Entry[] = []
  for (const f of await readdir(path.join(dir, at), { withFileTypes: true })) if (!SKIP.test(f.name) && !f.name.endsWith('.cuelight-plugin')) { const name = at ? `${at}/${f.name}` : f.name; if (f.isDirectory()) out.push(...await gather(dir, name)); else if (f.isFile()) out.push({ name, data: await readFile(path.join(dir, name)) }) }
  return out
}
const load = async () => { if (!existsSync(path.join(root, 'plugin.json'))) throw new Error(`There is no plugin.json in ${root}.`); return pluginIn(await gather(root)) }
type Code = Record<string, Record<string, { context?: string }>>
const code = async (file: string) => await import(`${pathToFileURL(path.join(root, file)).href}?${Date.now()}`) as Code

/** Files in the assets folder, the way plugins get them in the editor. */
function assets(files: Entry[]) {
  for (const f of files) if (/^assets\/.*\.(ttf|otf|woff2?)$/i.test(f.name)) GlobalFonts.register(f.data, path.basename(f.name).replace(/\.\w+$/, ''))
  return (name: string) => {
    const f = files.find(f => f.name === `assets/${name}`); if (!f) throw new Error(`The plugin has no file "${name}" in its assets folder.`)
    return /\.(png|jpe?g|webp|gif|avif)$/i.test(name) ? loadImage(f.data) : /\.json$/i.test(name) ? JSON.parse(f.data.toString('utf8')) : /\.(txt|csv|svg|glsl|vert|frag)$/i.test(name) ? f.data.toString('utf8') : f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.length)
  }
}
const STAGE = { w: 1920, h: 1080 }, SCALE = 0.5
/** A window on a wallpaper, for effects to work on. */
function sample() {
  const c = createCanvas(STAGE.w * SCALE, STAGE.h * SCALE), x = c.getContext('2d'); x.scale(SCALE, SCALE)
  x.fillStyle = '#edf0f9'; x.beginPath(); x.roundRect(460, 240, 1000, 600, 24); x.fill(); x.fillStyle = '#2c3a63'; x.fillRect(460, 290, 1000, 4)
  for (const [i, k] of ['#ff6b5f', '#ffbe55', '#4cc38a'].entries()) { x.fillStyle = k; x.beginPath(); x.arc(500 + i * 34, 266, 10, 0, 7); x.fill() }
  x.fillStyle = '#18223f'; x.font = 'bold 110px sans-serif'; x.fillText('Cuelight', 540, 500); x.fillStyle = '#c93f3f'; x.fillRect(540, 580, 380, 90); x.fillStyle = '#3b82f6'; x.fillRect(960, 580, 380, 90); return c
}
async function drawer(m: Manifest, files: Entry[]) {
  const c = await code(m.visuals!), paint = painter(c, (w, h) => createCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))) as never, assets(files) as never)
  const test = sample(), picture = await loadImage(createPicture())
  return {
    code: c,
    async shot(v: Visual, effect: boolean, k: number, props: Record<string, unknown> = {}) {
      const size = effect || (v as Manifest['layers'][number]).full ? STAGE : { w: (v as Manifest['layers'][number]).width, h: (v as Manifest['layers'][number]).height }, time = k * v.duration * 0.999, scale = Math.min(1, 1280 / Math.max(size.w, size.h)), given = fill(v.fields, props)
      const canvas = await paint({ slot: 'check', use: `${m.id}/${v.id}`, props: given, pictures: Object.fromEntries(v.fields.filter(f => f.kind === 'picture').map(f => [f.key, given[f.key] ? picture : null])), w: size.w, h: size.h, pw: effect ? test.width : Math.round(size.w * scale), ph: effect ? test.height : Math.round(size.h * scale), time, duration: v.duration, progress: k, fps: 60, seed: 7, stage: STAGE, style: { primary: '#3b82f6', accent: '#ffbe55', bg: '#18223f', text: '#edf0f9' }, ...(effect ? { box: { x: 960, y: 540, w: 1000, h: 600, rotation: 0 }, picture: test } : {}) } as never) as unknown as Canvas
      return canvas
    },
  }
}
function createPicture() { const c = createCanvas(320, 200), x = c.getContext('2d'); x.fillStyle = '#ffbe55'; x.fillRect(0, 0, 320, 200); x.fillStyle = '#18223f'; x.beginPath(); x.arc(160, 100, 70, 0, 7); x.fill(); return c.toBuffer('image/png') }
const pixels = (c: Canvas) => Buffer.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data)
const visuals = (m: Manifest) => [...m.layers.map(v => ({ v: v as Visual, effect: false })), ...m.effects.map(v => ({ v: v as Visual, effect: true }))]

async function check() {
  const bad: string[] = [], note: string[] = [], { manifest: m, files } = await load(), text = (f: string) => files.find(x => x.name === f)!.data.toString('utf8')
  const size = files.reduce((n, f) => n + f.data.length, 0); if (size > 5 * MB) note.push(`It is ${(size / MB).toFixed(1)} MB. Leave out files it doesn't use.`)
  for (const f of [m.visuals, m.script].filter(f => f !== undefined)) {
    if (/^\s*(import\s[^(]|export\s[^=;{]*\sfrom\s)|\bfrom\s+['"]\.{0,2}\/?/m.test(text(f)) && /\bfrom\s+['"]|^\s*import\s*['"]/m.test(text(f))) bad.push(`${f} imports other files. It has to be one file: put everything in it, or bundle it.`)
    for (const [r, why] of [[/\b(document|window|localStorage)\s*[.[]/, 'there is no page there. Draw on the canvas, or use a panel for controls'], [/\brequire\s*\(/, 'it is not a Node program. Use "background" for that'], [/\bfetch\s*\((?<!cuelight\.fetch\()/, 'it can\'t reach the internet itself. Use cuelight.fetch and name the website under access.websites']] as const) if (r.test(text(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))) bad.push(`${f} uses something that isn't there: ${why}.`)
  }
  if (m.visuals && /\b(Date\.now|performance\.now|new Date\(\))/.test(text(m.visuals))) bad.push(`${m.visuals} looks at the clock. Use f.time, so every frame comes out the same each time it is drawn.`)
  if (m.visuals && !bad.length) {
    const d = await drawer(m, files)
    for (const { v, effect } of visuals(m)) {
      const say = (t: string) => bad.push(`${effect ? 'Effect' : 'Layer'} ${v.id}: ${t}`)
      if ((d.code[effect ? 'effects' : 'layers']?.[v.id]?.context ?? '2d') !== '2d') { note.push(`${v.id} draws with the graphics card, which can only be checked in Cuelight itself.`); continue }
      try {
        const times = [0, 0.13, 0.5, 0.77, 1], began = performance.now(), first: Buffer[] = []
        for (const k of times) first.push(pixels(await d.shot(v, effect, k)))
        const each = (performance.now() - began) / times.length
        for (const i of [3, 0, 4, 2, 1]) if (!pixels(await d.shot(v, effect, times[i])).equals(first[i])) { say('the same moment looks different when it is drawn again. Work everything out from f.time and f.random, and keep nothing between frames.'); break }
        if (first.every(b => b.every((x, i) => i % 4 !== 3 || x === 0))) say('it draws nothing.')
        if (each > 60) note.push(`${v.id} takes ${Math.round(each)} ms a frame, which makes the preview slow. Aim for less than 16.`)
        // Settings at their limits, and left empty, must not break it.
        for (const f of v.fields) for (const x of f.kind === 'number' ? [f.min, f.max] : f.kind === 'text' || f.kind === 'long' ? ['', 'A much longer text than anyone planned for, to see what happens'] : f.kind === 'picture' ? ['', 'test'] : []) if (x !== undefined) await d.shot(v, effect, 0.6, { [f.key]: x }).catch(e => say(`with ${f.key} set to ${JSON.stringify(x)}: ${e.message}`))
      } catch (e) { say((e as Error).message) }
    }
  }
  for (const at of ['script', 'background'] as const) {
    const f = m[at]; if (!f || bad.length) continue
    try { const c = await code(f); for (const [kind, list] of [['commands', m.commands.filter(x => !x.panel && !x.edits)], ['tools', m.tools]] as const) for (const x of list) if ((x.in ?? (m.script ? 'script' : 'background')) === at && typeof c[kind]?.[x.id] !== 'function') bad.push(`${f} has no ${kind}.${x.id}. Export it: export const ${kind} = { ${x.id}: async (input, cuelight) => { } }`) }
    catch (e) { bad.push(`${f} could not be started: ${(e as Error).message}`) }
  }
  for (const p of m.panels) {
    const h = text(p.file), dir = path.posix.dirname(p.file)
    for (const [, tag, , href] of h.matchAll(/<(script|link|img)\b([^>]*?)\s(?:src|href)=["']([^"']+)["']/gi)) if (/^(https?:)?\/\//.test(href)) bad.push(`${p.file} loads ${href}. Panels can't load anything from the internet, so put the file in the plugin.`); else if (!/^(data:|#)/.test(href) && !files.some(f => f.name === path.posix.normalize(path.posix.join(dir, href)))) bad.push(`${p.file} uses ${href} in a <${tag}>, which isn't there.`)
  }
  if (!m.about) note.push('Add "about" to plugin.json, so people know what it does.')
  if (wants(m).some(w => w.risky || /^(website|edit)/.test(w.key)) && !m.access.why) note.push('Add "why" under access in plugin.json. People see it when they decide whether to add your plugin.')
  if (!files.some(f => /^readme/i.test(f.name))) note.push('Add a README.md, so people who find it on GitHub know what it is.')
  for (const n of note) console.log(`Note: ${n}`)
  for (const b of bad) console.log(`Problem: ${b}`)
  console.log(bad.length ? `\n${bad.length} ${bad.length === 1 ? 'problem' : 'problems'} to fix in ${m.name}.` : `\n${m.name} ${m.version} looks good. People will be asked to allow: ${wants(m).map(w => w.text).join('; ') || 'nothing, it only draws'}.`)
  if (bad.length) process.exitCode = 1
}
async function preview() {
  const { manifest: m, files } = await load(); if (!m.visuals) return console.log('This plugin draws nothing. Look at its panels in Cuelight.')
  const d = await drawer(m, files), out = path.join(root, 'preview'); await mkdir(out, { recursive: true })
  for (const { v, effect } of visuals(m)) {
    if ((d.code[effect ? 'effects' : 'layers']?.[v.id]?.context ?? '2d') !== '2d') { console.log(`${v.id} draws with the graphics card. Look at it in Cuelight.`); continue }
    const times = [0.04, 0.2, 0.4, 0.6, 0.8, 1], sheet = createCanvas(1500, 80), x = sheet.getContext('2d'); let w = 480, h = 270
    for (const [i, k] of times.entries()) {
      const c = await d.shot(v, effect, k, Object.fromEntries(v.fields.map(f => [f.key, f.kind === 'picture' ? 'test' : defaultOf(f)])))
      if (!i) { const s = Math.min(480 / c.width, 400 / c.height); w = Math.round(c.width * s); h = Math.round(c.height * s); sheet.height = (h + 44) * 2 + 16; x.fillStyle = '#18223f'; x.fillRect(0, 0, sheet.width, sheet.height) }
      const px = 15 + (i % 3) * 490 + (480 - w) / 2, py = 12 + Math.floor(i / 3) * (h + 44); x.fillStyle = '#33456f'; x.fillRect(px, py, w, h); x.drawImage(c, px, py, w, h)
      x.fillStyle = '#edf0f9'; x.font = '15px sans-serif'; x.fillText(`${(k * v.duration).toFixed(2)} s`, px, py + h + 22)
    }
    const f = path.join(out, `${v.id}.png`); await writeFile(f, sheet.toBuffer('image/png')); console.log(f)
  }
}
async function pack() { const { manifest: m, files } = await load(), f = path.resolve(path.dirname(root), `${m.id}-${m.version}.cuelight-plugin`); await writeFile(f, tar(files)); console.log(`${f}\nPeople add it in Cuelight under Settings > Plugins > From a file.`) }
async function create() {
  if (existsSync(root) && (await readdir(root)).length) throw new Error(`${root} already has something in it.`)
  const id = path.basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'my-plugin', name = (id[0].toUpperCase() + id.slice(1)).replaceAll('-', ' ')
  await mkdir(root, { recursive: true })
  await writeFile(path.join(root, 'plugin.json'), `${JSON.stringify({ cuelight: 1, id, name, version: '1.0.0', about: 'Says what it adds in one sentence.', author: '', visuals: 'visuals.js', layers: [{ id: 'badge', name, about: 'A round badge with a word in it', width: 480, height: 480, duration: 4, fields: [{ key: 'text', kind: 'text', label: 'Text', default: 'New' }, { key: 'color', kind: 'color', label: 'Color', default: '#ffbe55' }] }] }, null, 2)}\n`)
  await writeFile(path.join(root, 'visuals.js'), `// Everything this plugin draws. Each layer in plugin.json has a function here with the same id.
export const layers = {
  badge: {
    draw(ctx, f) {
      // f.time is in seconds. The same time always has to give the same picture.
      const grow = f.easeOut(f.time / 0.5), turn = Math.sin(f.time * 2) * 0.05
      ctx.translate(f.w / 2, f.h / 2)
      ctx.rotate(turn)
      ctx.scale(grow, grow)
      ctx.fillStyle = f.props.color
      ctx.beginPath()
      ctx.arc(0, 0, f.w * 0.42, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#18223f'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = \`700 \${f.w * 0.2}px sans-serif\`
      ctx.fillText(f.props.text, 0, 0, f.w * 0.7)
    },
  },
}
`)
  await writeFile(path.join(root, 'README.md'), `# ${name}\n\nA plugin for [Cuelight](https://github.com/spoonancer/cuelight).\n\n## Add it\n\nIn Cuelight, open Settings > Plugins and paste the link of this page.\n`)
  console.log(`Made ${root}\n\nTry it: in Cuelight, open Settings > Plugins > From a folder I'm working in, and choose that folder.\nIt loads again whenever you save a file.\n\nCheck it:  npm run plugin -- check ${root}`)
}
try { const run = { create, check, preview, pack }[what as 'check']; if (!run || !given || rest.length) { console.log(HELP); process.exitCode = what ? 1 : 0 } else await run() } catch (e) { console.error((e as Error).message); process.exitCode = 1 }
