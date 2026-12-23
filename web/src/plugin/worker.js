/* Runs a plugin's code. It sits in a worker inside a sealed frame: no page, no files, no internet, and no way to reach the editor but the port it is given. The two shared files come before this one. */
let port, code, paint, cuelight, take
const files = new Map(), pictures = new Map(), decoded = new Map()
const say = (m, move) => port.postMessage(m, move ?? [])
const problem = e => String(e?.message ?? e).slice(0, 600) + (e?.stack ? `\n${String(e.stack).split('\n').slice(0, 4).join('\n')}`.replace(/blob:null\/[\w-]+/g, 'plugin').slice(0, 600) : '')
self.addEventListener('unhandledrejection', e => say({ broken: problem(e.reason) }))
const asset = name => {
  if (decoded.has(name)) return decoded.get(name)
  const f = files.get(name); if (!f) throw new Error(`The plugin has no file "${name}" in its assets folder.`)
  const v = /\.(png|jpe?g|webp|gif|avif)$/i.test(name) ? createImageBitmap(new Blob([f])) : /\.(json)$/i.test(name) ? JSON.parse(new TextDecoder().decode(f)) : /\.(txt|csv|svg|glsl|vert|frag)$/i.test(name) ? new TextDecoder().decode(f) : f
  decoded.set(name, v); return v
}
let line = Promise.resolve()
async function draw({ job, put }) {
  const made = {}
  try {
    for (const [id, bitmap] of put) { pictures.get(id)?.close(); pictures.set(id, bitmap) }
    for (const [key, id] of Object.entries(job.pictures)) made[key] = pictures.get(id) ?? null
    const canvas = await paint({ ...job, pictures: made }), bitmap = canvas.transferToImageBitmap()
    say({ drawn: job.n, bitmap }, [bitmap])
  } catch (e) { say({ drawn: job.n, error: problem(e) }) }
  finally { job.picture?.close() }
}
self.onmessage = async e => {
  self.onmessage = null; port = e.ports[0]
  const { source, assets } = e.data
  for (const [name, data] of assets) files.set(name, data)
  const link = connectCuelight(m => say(m)); cuelight = link.cuelight; take = link.take
  try {
    for (const [name, data] of assets) if (/\.(ttf|otf|woff2?)$/i.test(name)) self.fonts.add(await new FontFace(name.replace(/^.*\/|\.\w+$/g, ''), data).load())
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    code = await import(url); URL.revokeObjectURL(url)
    paint = painter(code, (w, h) => new OffscreenCanvas(w, h), asset)
    // Pictures are made one after another, in the order they were asked for.
    port.onmessage = ({ data: m }) => { if (m.job) line = line.then(() => draw(m)); else if (m.call) void serveCall(code, m, cuelight, v => say(v)); else take(m) }
    await code.start?.(cuelight)
  } catch (err) { return say({ broken: problem(err), start: true }) }
  say({ ready: true })
}
