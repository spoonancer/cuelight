/** A panel made by a plugin: a page of its own in a sealed frame, dressed in the editor's colors. */
import { useEffect, useRef, useState } from 'react'
import client from '../../../shared/plugin-client.js?raw'
import { openSettings } from '../settings.tsx'
import { useApp } from '../client.ts'
import { ask, listenIn, panelOf, run, usePlugins } from './host.ts'
import { fileOf } from './sandbox.ts'
import type { Plugin } from '../../../shared/plugins.ts'

const CSP = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src blob: data:; media-src blob: data:; font-src blob: data:; form-action 'none'; base-uri 'none'; webrtc 'block'"
/** The names plugins use for the editor's colors, which outlive changes to its own. */
const COLORS = { background: 'flat', button: 'raise', hover: 'hover', line: 'edge', text: 'ink', muted: 'soft', field: 'well', accent: 'cue', 'on-accent': 'on-cue', bad: 'bad' }
const colors = () => { const s = getComputedStyle(document.documentElement); return Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [`--${k}`, s.getPropertyValue(`--${v}`).trim()])) }
const STYLE = `*{box-sizing:border-box}html{color-scheme:var(--scheme)}body{margin:0;padding:12px;font:13px/1.45 system-ui,sans-serif;color:var(--text);background:var(--background);overflow-wrap:anywhere}h1,h2,h3{font-size:13px;font-weight:600;margin:0 0 8px}p{margin:0 0 10px}small,.muted{color:var(--muted)}
button{font:inherit;color:inherit;min-height:28px;padding:4px 10px;border:0;border-radius:6px;background:var(--button);cursor:pointer}button:hover:not(:disabled){background:var(--hover)}button:disabled{opacity:.4}button.primary{background:var(--accent);color:var(--on-accent);font-weight:600}:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
input,select,textarea{font:inherit;color:inherit;width:100%;min-height:28px;padding:4px 8px;border:1px solid transparent;border-radius:5px;background:var(--field);accent-color:var(--accent)}input[type=checkbox],input[type=radio]{width:15px;min-height:15px}input[type=color]{padding:2px}label{display:block;margin-bottom:8px}`
// The first message brings the line to the editor. In a window of its own it comes from the main one, so it isn't from the parent.
const START = `{let port,early=[],link=connectCuelight((m,move)=>port?port.postMessage(m,move||[]):early.push(m));window.cuelight=link.cuelight;const wear=c=>{for(const k in c)document.documentElement.style.setProperty(k,c[k])};
addEventListener('message',function on(e){if(!e.ports[0])return;removeEventListener('message',on);port=e.ports[0];port.onmessage=({data:m})=>m.wear?wear(m.wear):link.take(m);for(const m of early)port.postMessage(m)});
addEventListener('error',e=>port&&port.postMessage({broken:String(e.error&&e.error.stack||e.message)}));addEventListener('unhandledrejection',e=>port&&port.postMessage({broken:String(e.reason&&e.reason.stack||e.reason)}))}`

const dataUrl = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(b) })
/** Puts the files a page asks for inside it, because the frame it runs in can't load any. */
async function page(p: Plugin, file: string) {
  const d = new DOMParser().parseFromString(await (await fileOf(p, file)).text(), 'text/html'), at = (href: string) => new URL(href, `http://p/${file}`).pathname.slice(1), near = (v: string | null) => !!v && !/^([a-z]+:|\/\/|#)/i.test(v)
  await Promise.all([
    ...[...d.querySelectorAll('script[src]')].map(async s => { const src = s.getAttribute('src'); if (!near(src)) return s.remove(); s.textContent = (await (await fileOf(p, at(src!))).text()).replaceAll('</script', '<\\/script'); s.removeAttribute('src') }),
    ...[...d.querySelectorAll('link[rel~=stylesheet][href]')].map(async l => { const s = d.createElement('style'), href = l.getAttribute('href'); if (near(href)) s.textContent = await (await fileOf(p, at(href!))).text(); l.replaceWith(s) }),
    ...[...d.querySelectorAll('img[src],source[src],audio[src],video[src]')].map(async i => { const src = i.getAttribute('src'); if (near(src)) i.setAttribute('src', await dataUrl(await (await fileOf(p, at(src!))).blob())) }),
  ])
  d.querySelectorAll('meta[http-equiv]').forEach(m => m.remove())
  const vars = Object.entries(colors()).map(([k, v]) => `${k}:${v}`).join(';'), head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>:root{${vars};--scheme:light dark}${STYLE}</style><script>${client.replaceAll('export ', '')}\n${START}</script>`
  return `<!doctype html><html><head>${head}${d.head.innerHTML}</head><body>${d.body.innerHTML}</body></html>`
}

export function PluginPanel({ id }: { id: string }) {
  const list = usePlugins(), found = panelOf(list, id), p = found?.plugin, file = found?.panel?.file, theme = useApp().theme, frame = useRef<HTMLIFrameElement>(null), port = useRef<MessagePort>(null), [html, setHtml] = useState(''), [bad, setBad] = useState('')
  useEffect(() => { let on = true; setBad(''); if (p && file) page(p, file).then(h => { if (on) setHtml(h) }, e => { if (on) setBad(e.message) }); return () => { on = false } }, [p?.id, p?.rev, file])
  useEffect(() => { const t = setTimeout(() => port.current?.postMessage({ wear: colors() }), 60); return () => clearTimeout(t) }, [theme])
  const heard = useRef(new Set<string>())
  useEffect(() => p && listenIn({ plugin: p, tell: (event, value) => { if (heard.current.has(event)) port.current?.postMessage({ event, value }) } }), [p?.id, p?.rev])
  if (!p || !file) return <div className="nothing"><p>{list.length || found ? 'The plugin this panel belongs to is turned off or not installed.' : 'This panel belongs to a plugin.'}</p><button onClick={() => openSettings('plugins')}>Open plugins</button></div>
  if (bad) return <div className="nothing"><p>{p.manifest!.name} could not show this panel. {bad}</p></div>
  // The page starts over whenever the panel moves to another window, so it gets a new line to the editor each time.
  const start = () => {
    port.current?.close(); heard.current.clear(); const { port1, port2 } = new MessageChannel(); port.current = port1
    port1.onmessage = ({ data: m }) => {
      if (typeof m.broken === 'string') return setBadQuiet(p, m.broken)
      if (!m.ask) return
      const args = Array.isArray(m.args) ? m.args : [], reply = (body: object) => { try { port1.postMessage({ answer: m.ask, ...body }) } catch { port1.postMessage({ answer: m.ask, error: 'That could not be handed to the panel.' }) } }
      if (m.what === 'listen') { heard.current.add(String(args[0])); return reply({ value: true }) }
      void (m.what === 'call' ? run(p, 'calls', String(args[0]), args[1]) : ask(p, String(m.what), args)).then(value => reply({ value }), e => reply({ error: String(e?.message ?? e) }))
    }
    frame.current?.contentWindow?.postMessage({ hello: true }, '*', [port2]); port1.postMessage({ wear: colors() })
  }
  return html ? <iframe ref={frame} key={`${p.id}${p.rev}`} className="plugframe" title={found.panel!.name} sandbox="allow-scripts allow-forms" srcDoc={html} onLoad={start} /> : null
}
const setBadQuiet = (p: Plugin, text: string) => console.warn(`${p.id}: ${text}`)
