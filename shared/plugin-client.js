/**
 * The `cuelight` object that plugins use. This runs next to the plugin's own code: in a worker or a panel, where it can
 * only send messages out, or in the separate program of a plugin with background code. The other side checks every request.
 */
export function connectCuelight(post) {
  let count = 0
  const waiting = new Map(), hearing = new Map()
  const ask = (what, ...args) => new Promise((ok, no) => { const id = ++count; waiting.set(id, { ok, no }); try { post({ ask: id, what, args }) } catch (e) { waiting.delete(id); no(e) } })
  const bytes = data => Uint8Array.from(atob(data), c => c.charCodeAt(0))
  const cuelight = {
    /** Reading and changing the project. */
    project: () => ask('project'),
    edit: (edits, label) => ask('edit', Array.isArray(edits) ? edits : [edits], label),
    addLayer: layer => ask('addLayer', layer),
    frame: (time, width) => ask('frame', time, width),
    importFile: (name, data) => ask('importFile', name, data),
    exportVideo: options => ask('exportVideo', options ?? {}),
    /** Files the person picks, and files made for them. */
    pickFile: options => ask('pickFile', options ?? {}),
    saveFile: (name, data) => ask('saveFile', name, data),
    asset: name => ask('asset', name),
    /** Websites named in plugin.json. */
    fetch: async (url, options = {}) => {
      const r = await ask('fetch', String(url), { method: options.method, headers: options.headers && Object.fromEntries(typeof options.headers.entries === 'function' ? options.headers.entries() : Object.entries(options.headers)), body: options.body }), data = bytes(r.data)
      return { status: r.status, ok: r.status >= 200 && r.status < 300, headers: r.headers, bytes: async () => data, text: async () => new TextDecoder().decode(data), json: async () => JSON.parse(new TextDecoder().decode(data)) }
    },
    /** What the person is doing. */
    time: () => ask('time'), seek: t => ask('seek', t), play: () => ask('play'), pause: () => ask('pause'),
    selection: () => ask('selection'), select: ids => ask('select', ids),
    notify: (text, bad) => ask('notify', String(text), !!bad), openPanel: id => ask('openPanel', id),
    /** Kept between uses, for this plugin only. */
    store: { get: key => ask('storeGet', key), set: (key, value) => ask('storeSet', key, value) },
    /** Runs a function the plugin exports as `calls` in its script or background file. */
    call: (name, input) => ask('call', name, input),
    on: (event, run) => { const set = hearing.get(event) ?? new Set(); hearing.set(event, set); set.add(run); ask('listen', event).catch(e => console.error(e)); return () => set.delete(run) },
  }
  const take = m => {
    if (m.answer) { const w = waiting.get(m.answer); waiting.delete(m.answer); if (w) { if (m.error !== undefined) w.no(new Error(m.error)); else w.ok(m.value) } }
    else if (m.event) for (const run of hearing.get(m.event) ?? []) try { run(m.value) } catch (e) { console.error(e) }
  }
  return { cuelight, take }
}
/** Runs what a plugin exports when it is asked for by name. */
export async function serveCall(code, m, cuelight, post) {
  try {
    const run = code[m.kind]?.[m.name]
    if (typeof run !== 'function') throw new Error(`The plugin has no ${m.kind}.${m.name}. Export it: export const ${m.kind} = { ${m.name}: async (input, cuelight) => { } }`)
    post({ done: m.call, value: await run(m.input ?? {}, cuelight) })
  } catch (e) { post({ done: m.call, error: String(e?.message ?? e) }) }
}
