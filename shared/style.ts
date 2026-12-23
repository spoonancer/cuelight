/** A style's values, put in place of the names that stand for them. Drawing happens after this, so changing the style changes everything at once. */
import { type Layer, type LayerOf, type Project, type Tokens, tokensSchema } from './schema.ts'

export const PLAIN: Tokens = tokensSchema.parse({ colors: { primary: '#2f7cf6', accent: '#ffb648', bg: '#141823', text: '#ffffff' }, captions: {}, callout: {}, motion: {} })
export const tokensOf = (p: Project) => p.settings.style?.tokens ?? PLAIN

const NAME = /^\$(primary|accent|bg|text)$/i
/** A style's own values may use its colors by name too. */
export const paint = (t: Tokens, c: string) => { const m = NAME.exec(c); return m ? t.colors[m[1].toLowerCase() as keyof Tokens['colors']] : c }

function swap(v: unknown, t: Tokens): unknown {
  if (typeof v === 'string') return v[0] === '$' ? paint(t, v) : v
  if (Array.isArray(v)) { let out: unknown[] | null = null; for (let i = 0; i < v.length; i++) { const n = swap(v[i], t); if (n !== v[i]) (out ??= [...v])[i] = n } return out ?? v }
  if (!v || typeof v !== 'object') return v
  let out: Record<string, unknown> | null = null
  for (const [k, x] of Object.entries(v)) {
    // Long lists of numbers hold no names.
    if (k === 'words' || k === 'points' || k === 'cues') continue
    const n = k === 'ease' && x === 'style' ? `spring:${t.motion.stiffness}:${t.motion.damping}` : k === 'preset' && x === 'style' ? t.motion.transition : k === 'font' && x === 'heading' ? t.headingFont : k === 'font' && x === 'body' ? t.bodyFont : k === 'shading' && x === 'style' ? t.shading : k === 'text' || k === 'code' || k === 'body' && typeof x === 'string' ? x : swap(x, t)
    if (n !== x) (out ??= { ...v } as Record<string, unknown>)[k] = n
  }
  return out ?? v
}
const ROLES = {
  heading: (t: Tokens) => ({ font: t.headingFont, color: t.colors.text, weight: 800 as const }),
  body: (t: Tokens) => ({ font: t.bodyFont, color: t.colors.text, weight: 400 as const }),
  callout: (t: Tokens) => ({ font: t.bodyFont, weight: 800 as const, color: paint(t, t.callout.color), background: paint(t, t.callout.background), radius: t.callout.radius, padding: t.callout.padding }),
  label: (t: Tokens) => ({ font: t.monoFont, weight: 400 as const, color: t.colors.accent }),
}
function dress(l: Layer, t: Tokens, tall: boolean): Layer {
  let out = swap(l, t) as Layer
  if (out.type === 'text' && out.role) out = { ...out, ...ROLES[out.role](t) }
  if (out.type === 'captions' && out.styled) { const { tallSize, tallPerCaption, ...c } = t.captions; out = { ...out, ...c, ...(tall ? { size: tallSize, perCaption: tallPerCaption } : {}), color: paint(t, c.color), activeColor: paint(t, c.activeColor), background: paint(t, c.background) } as LayerOf<'captions'> }
  return out
}
const layers = new WeakMap<Layer, { t: Tokens; tall: boolean; to: Layer }>(), projects = new WeakMap<Project, Project>()
export function resolve(p: Project): Project {
  const had = projects.get(p)
  if (had) return had
  const t = tokensOf(p), tall = p.settings.height > p.settings.width
  const next = p.layers.map(l => { let m = layers.get(l); if (!m || m.t !== t || m.tall !== tall) layers.set(l, m = { t, tall, to: dress(l, t, tall) }); return m.to })
  const most = t.motion.maxZoom, camera = p.camera.map(c => { const s = swap(c, t) as typeof c; return p.settings.style && most && s.zoom > most ? { ...s, zoom: most } : s })
  const settings = swap(p.settings, t) as Project['settings'], out: Project = next.every((l, i) => l === p.layers[i]) && camera.every((c, i) => c === p.camera[i]) && settings === p.settings ? p : { ...p, settings: { ...settings, style: p.settings.style }, layers: next, camera }
  projects.set(p, out); projects.set(out, out)
  return out
}
