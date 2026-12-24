/**
 * Where plugins run. Their code never touches the editor's own page: it runs in a worker inside a frame that has no
 * address, no access to files or the internet, and can only send messages through one port. Everything that comes out of
 * that port is checked here or by the server.
 */
import client from '../../../shared/plugin-client.js?raw'
import drawing from '../../../shared/plugin-draw.js?raw'
import worker from './worker.js?raw'
import type { Picture, PluginJob } from '../../../shared/render.ts'
import { fill, visualOf, works, type Plugin } from '../../../shared/plugins.ts'

const BOOT = `${client.replaceAll('export ', '')}\n${drawing.replaceAll('export ', '')}\n${worker}`
const CSP = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; img-src blob: data:; font-src blob: data:"
/** The frame only starts the worker and hands it the port, so there is nothing in it for a plugin to get at. */
const FRAME = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${CSP}"><script>onmessage=e=>{onmessage=null;const u=URL.createObjectURL(new Blob([e.data.boot],{type:'text/javascript'})),w=new Worker(u),p=e.ports[0];w.onerror=x=>{x.preventDefault();w.postMessage({});parent.postMessage({broken:String(x.message||'The code could not be read')},'*')};w.postMessage({source:e.data.source,assets:e.data.assets},[p,...e.data.assets.map(a=>a[1])])}</script>`

export type Ask = (plugin: Plugin, what: string, args: unknown[]) => Promise<unknown>
const pluginFile = async (p: Plugin, name: string) => { const r = await fetch(`/plugin/${p.id}/${name.split('/').map(encodeURIComponent).join('/')}?rev=${p.rev}`); if (!r.ok) throw new Error(`The file ${name} of the plugin ${p.id} is missing.`); return r }
export const fileOf = pluginFile

type Message = { ready?: true; broken?: string; drawn?: number; bitmap?: ImageBitmap; error?: string; done?: number; value?: unknown; ask?: number; what?: string; args?: unknown[] }
export class Sandbox {
  readonly plugin: Plugin
  readonly ready: Promise<void>
  dead = ''
  #frame = document.createElement('iframe')
  #port: MessagePort
  #count = 0
  #waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void; timer: number }>()
  #had = new Set<string>()
  #off: () => void
  /** Things the plugin wants to hear about, such as the playhead. */
  hears = new Set<string>()
  constructor(plugin: Plugin, file: string, ask: Ask, wait = 15000) {
    this.plugin = plugin
    const { port1, port2 } = new MessageChannel(), frame = this.#frame; this.#port = port1
    frame.setAttribute('sandbox', 'allow-scripts'); frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
    let done!: () => void, fail!: (e: Error) => void
    this.ready = new Promise((ok, no) => { done = ok; fail = no }); this.ready.catch(() => {})
    const timer = window.setTimeout(() => this.close('It took too long to start.'), wait)
    this.#fail = e => { clearTimeout(timer); fail(e) }
    const heard = (e: MessageEvent) => { if (e.source === frame.contentWindow && typeof e.data?.broken === 'string') this.close(e.data.broken) }
    addEventListener('message', heard); this.#off = () => removeEventListener('message', heard)
    port1.onmessage = ({ data }: { data: Message }) => {
      if (data.ready) { clearTimeout(timer); return done() }
      if (typeof data.broken === 'string') { if ((data as { start?: boolean }).start) this.close(data.broken); else console.warn(`${plugin.id}: ${data.broken}`); return }
      if (data.ask) { if (data.what === 'listen') { this.hears.add(String(data.args?.[0])); return this.#say({ answer: data.ask, value: true }) } void ask(plugin, String(data.what), Array.isArray(data.args) ? data.args : []).then(value => this.#say({ answer: data.ask, value }), e => this.#say({ answer: data.ask, error: String(e?.message ?? e) })); return }
      const n = data.drawn ?? data.done, w = n === undefined ? undefined : this.#waiting.get(n)
      if (!w) return data.bitmap?.close()
      this.#waiting.delete(n!); clearTimeout(w.timer)
      if (data.error !== undefined) w.no(new Error(data.error)); else w.ok((data.bitmap ?? data.value) as never)
    }
    frame.onload = async () => {
      frame.onload = null
      try {
        const names = ((await (await fetch(`/api/plugins/assets?id=${plugin.id}`)).json()) as { files: string[] }).files
        const [source, ...assets] = await Promise.all([pluginFile(plugin, file).then(r => r.text()), ...names.map(async n => [n.replace(/^assets\//, ''), await (await pluginFile(plugin, n)).arrayBuffer()] as const)])
        frame.contentWindow!.postMessage({ boot: BOOT, source, assets }, '*', [port2, ...(assets as [string, ArrayBuffer][]).map(a => a[1])])
      } catch (e) { this.close((e as Error).message) }
    }
    frame.srcdoc = FRAME; document.body.append(frame)
  }
  #fail: (e: Error) => void
  #say(m: object, move: Transferable[] = []) { try { this.#port.postMessage(m, move) } catch (e) { this.#port.postMessage({ answer: (m as { answer?: number }).answer, error: `That can't be handed to a plugin: ${(e as Error).message}` }) } }
  /** Ends it for good. Taking the frame away also stops code that never ends. */
  close(why = '') {
    if (this.dead) return
    this.dead = why || 'closed'; this.#off(); this.#frame.remove(); this.#port.close(); this.#fail(new Error(this.dead))
    for (const w of this.#waiting.values()) { clearTimeout(w.timer); w.no(new Error(this.dead)) }
    this.#waiting.clear()
  }
  #send<T>(make: (n: number) => [object, Transferable[]], ms: number, slow: string) {
    return this.ready.then(() => new Promise<T>((ok, no) => {
      if (this.dead) return no(new Error(this.dead))
      const n = ++this.#count, timer = window.setTimeout(() => this.close(slow), ms)
      this.#waiting.set(n, { ok, no, timer }); const [m, move] = make(n); this.#port.postMessage(m, move)
    }))
  }
  call(kind: string, name: string, input: unknown, ms = 10 * 60e3) { return this.#send<unknown>(n => [{ call: n, kind, name, input }, []], ms, 'It took too long to answer.') }
  tell(event: string, value: unknown) { if (this.hears.has(event)) this.#say({ event, value }) }
  draw(job: object, pictures: Record<string, { id: string; make: () => ImageBitmap | null }>, input: ImageBitmap | undefined, ms: number) {
    return this.#send<ImageBitmap>(n => {
      const put: [string, ImageBitmap][] = [], ids: Record<string, string> = {}
      for (const [key, p] of Object.entries(pictures)) { ids[key] = p.id; if (!this.#had.has(p.id)) { const b = p.make(); if (b) { this.#had.add(p.id); put.push([p.id, b]) } } }
      return [{ job: { ...job, n, pictures: ids, picture: input }, put }, [...put.map(p => p[1]), ...(input ? [input] : [])]]
    }, ms, 'It took too long to draw one picture, so it was stopped.')
  }
}

const copy = (source: CanvasImageSource, w: number, h: number) => { const c = new OffscreenCanvas(w, h); c.getContext('2d')!.drawImage(source, 0, 0, w, h); return c.transferToImageBitmap() }
let projects = 0
const serials = new WeakMap<object, number>(), serial = (o: object) => { let n = serials.get(o); if (!n) serials.set(o, n = ++projects); return n }

type Slot = { key: string; pic: Picture | null; n: number; wanted: string; busy: boolean; failed: string }
/** Keeps the latest picture of every plugin layer and effect, and asks for a new one when anything about it changed. */
export class PluginArt {
  #slots = new Map<string, Slot>()
  #boxes = new Map<string, { box: Sandbox; id: string; rev: number }>()
  #strikes = new Map<string, number>()
  #list: () => Plugin[]
  #redraw: () => void
  #ask: Ask
  #report: (p: Plugin, problem: string, off: boolean) => void
  #arrived = 0
  #n = 0
  /** Goes up when a picture or video of the project has loaded, because an effect may have been given the layer without it. */
  loaded = 0
  /** An export waits for exact pictures, and gives up instead of leaving something out. */
  #exact: boolean
  problem: Error | null = null
  constructor(o: { list: () => Plugin[]; redraw: () => void; ask: Ask; report?: (p: Plugin, problem: string, off: boolean) => void; exact?: boolean }) { this.#list = o.list; this.#redraw = o.redraw; this.#ask = o.ask; this.#report = o.report ?? (() => {}); this.#exact = !!o.exact }
  get busy() { return [...this.#slots.values()].some(s => s.busy) }
  #wake: (() => void)[] = []
  settled() { return this.busy ? new Promise<void>(ok => this.#wake.push(ok)) : Promise.resolve() }
  close() { for (const b of this.#boxes.values()) b.box.close(); this.#boxes.clear(); for (const s of this.#slots.values()) (s.pic?.source as ImageBitmap | undefined)?.close(); this.#slots.clear() }
  /** Lets go of pictures of layers that are gone, and of plugins that were changed or turned off. */
  tidy(ids: Set<string>) { for (const [k, s] of this.#slots) if (!s.busy && !ids.has(k.split('#')[0])) { (s.pic?.source as ImageBitmap | undefined)?.close(); this.#slots.delete(k) }
    if (!this.busy) for (const [id, b] of this.#boxes) if (!this.#list().some(p => p.id === id && p.rev === b.rev && works(p))) { b.box.close(); this.#boxes.delete(id) }
  }
  #sandbox(p: Plugin): Sandbox {
    const had = this.#boxes.get(p.id)
    if (had && had.rev === p.rev && !had.box.dead) return had.box
    had?.box.close(); if (had && had.rev !== p.rev) this.#strikes.delete(p.id)
    const box = new Sandbox(p, p.manifest!.visuals!, async () => { throw new Error('The file that draws can\'t use the cuelight object. Use the script file for that.') })
    this.#boxes.set(p.id, { box, id: p.id, rev: p.rev }); return box
  }
  draw(job: PluginJob, input: CanvasRenderingContext2D | undefined, picture: (id: string) => Picture | null): Picture | 'waiting' | 'missing' | 'broken' {
    const found = visualOf(this.#list(), job.use), want = input ? 'effect' : 'layer'
    if (!found || found.kind !== want) { if (this.#exact && !input) this.problem ??= new Error(`This video uses the plugin "${job.use.split('/')[0]}", which isn't installed or is turned off.`); return 'missing' }
    const { plugin } = found, props = fill(found.visual.fields, job.props), images = Object.fromEntries(found.visual.fields.filter(f => f.kind === 'picture').map(f => { const id = String(props[f.key]), pic = id ? picture(id) : null; return [f.key, pic && { id, pic }] }))
    let s = this.#slots.get(job.slot); if (!s) this.#slots.set(job.slot, s = { key: '', pic: null, n: 0, wanted: '', busy: false, failed: '' })
    const { project, props: _, ...rest } = job, [layer, at] = job.slot.split('#')
    let key = JSON.stringify([plugin.rev, rest, props, Object.values(images).map(i => !!i)])
    // An effect depends on everything its layer shows, and on the effects before it.
    if (input) key += ` ${serial(project)} ${this.loaded} ${this.#arrived} ${Array.from({ length: Number(at) }, (_, i) => this.#slots.get(`${layer}#${i}`)?.n ?? 0).join()}`
    if (s.key === key) return s.failed ? 'broken' : s.pic ?? 'waiting'
    if (!s.busy) {
      if ((this.#strikes.get(plugin.id) ?? 0) >= 2) return 'broken'
      const slot = s, box = this.#sandbox(plugin), bitmap = input ? copy(input.canvas as CanvasImageSource, job.pw, job.ph) : undefined
      s.busy = true; s.wanted = key
      const pictures = Object.fromEntries(Object.entries(images).flatMap(([k, i]) => i ? [[k, { id: i.id, make: () => { const f = Math.min(1, 4096 / Math.max(i.pic.width, i.pic.height)); return copy(i.pic.source, Math.max(1, Math.round(i.pic.width * f)), Math.max(1, Math.round(i.pic.height * f))) } }]] : []))
      void box.draw({ ...rest, props }, pictures, bitmap, this.#exact ? 30000 : 8000).then(b => {
        (slot.pic?.source as ImageBitmap | undefined)?.close(); slot.pic = { source: b, width: b.width, height: b.height }; slot.failed = ''
      }, (e: Error) => {
        slot.failed = e.message || 'It could not be drawn.'; this.problem ??= new Error(`The plugin "${plugin.manifest!.name}" ran into a problem: ${slot.failed.split('\n')[0]}`)
        const hung = !!box.dead, n = hung ? (this.#strikes.get(plugin.id) ?? 0) + 1 : 0; if (hung) this.#strikes.set(plugin.id, n)
        this.#report(plugin, slot.failed, n >= 2)
      }).finally(() => {
        slot.key = slot.wanted; slot.n = ++this.#n; slot.busy = false; if (!input) this.#arrived++
        this.#redraw(); if (!this.busy) this.#wake.splice(0).forEach(f => f())
      })
    }
    return s.failed ? 'broken' : s.pic ?? 'waiting'
  }
}
export { works }
