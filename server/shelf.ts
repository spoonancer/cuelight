import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { EditError, type Edit } from '../shared/edits.ts'
import { CHARACTERS, STYLES, styleSoundSchema, type SavedCharacter, type SavedStyle, type StyleSound } from '../shared/presets.ts'
import { castSchema, tokensSchema, type Cast, type Project, type Tokens } from '../shared/schema.ts'
import { PLAIN, tokensOf } from '../shared/style.ts'
import { SETTINGS } from './paths.ts'

export const STYLE_DIR = path.join(path.dirname(SETTINGS), 'styles'), CHARACTER_DIR = path.join(path.dirname(SETTINGS), 'characters')
const ID = /^[a-z0-9][a-z0-9-]{0,60}$/
const slug = (name: string) => `${name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'style'}-${randomUUID().slice(0, 4)}`
const json = async (f: string) => JSON.parse(await readFile(f, 'utf8')) as Record<string, unknown>
async function put(file: string, data: string | Buffer) { const tmp = `${file}.${randomUUID().slice(0, 6)}.tmp`; await writeFile(tmp, data); await rename(tmp, file) }
const pretty = (v: unknown) => JSON.stringify(v, null, 2)
const folders = async (dir: string) => (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory() && ID.test(d.name)).map(d => d.name)

/** Styles: each is a folder with tokens.json, audio.json, PLAYBOOK.md, RECIPE.md and a few reference pictures, so it can be shared or edited by hand. */
export class Styles {
  list: SavedStyle[] = STYLES
  async load() {
    const mine = await Promise.all((await folders(STYLE_DIR)).map(async (id): Promise<SavedStyle | null> => {
      const dir = path.join(STYLE_DIR, id)
      try {
        const { name, about, ...tokens } = await json(path.join(dir, 'tokens.json'))
        return { id, name: String(name ?? id).slice(0, 80), about: String(about ?? '').slice(0, 300), tokens: tokensSchema.parse(tokens), audio: styleSoundSchema.parse(await json(path.join(dir, 'audio.json')).catch(() => ({}))), playbook: (await readFile(path.join(dir, 'PLAYBOOK.md'), 'utf8').catch(() => '')).slice(0, 40000), recipe: (await readFile(path.join(dir, 'RECIPE.md'), 'utf8').catch(() => '')).slice(0, 40000),
          references: (await readdir(path.join(dir, 'references')).catch(() => [])).filter(f => /\.(jpe?g|png|webp)$/i.test(f)).sort().slice(0, 6), mine: true }
      } catch (e) { console.warn(`The style in ${id} could not be read: ${(e as Error).message}`); return null }
    }))
    this.list = [...mine.filter(s => s !== null).sort((a, b) => a.name.localeCompare(b.name)), ...STYLES]
    return this.list
  }
  async find(id: unknown) { const s = (await this.load()).find(s => s.id === id || s.name.toLowerCase() === String(id).toLowerCase()); if (!s) throw new EditError(`There is no style "${String(id)}". list_styles shows them.`); return s }
  picture(id: string, file: string) { return ID.test(id) && path.basename(file) === file ? { dir: path.join(STYLE_DIR, id, 'references'), name: file } : null }
  async save(s: { id?: string; name: string; about: string; tokens: Tokens; audio: StyleSound; playbook: string; recipe?: string }, pictures?: Buffer[]) {
    const id = s.id && ID.test(s.id) && !STYLES.some(x => x.id === s.id) ? s.id : slug(s.name), dir = path.join(STYLE_DIR, id)
    await mkdir(path.join(dir, 'references'), { recursive: true })
    await Promise.all([put(path.join(dir, 'tokens.json'), pretty({ name: s.name, about: s.about, ...tokensSchema.parse(s.tokens) })), put(path.join(dir, 'audio.json'), pretty(styleSoundSchema.parse(s.audio))), put(path.join(dir, 'PLAYBOOK.md'), s.playbook), ...(s.recipe === undefined ? [] : [put(path.join(dir, 'RECIPE.md'), s.recipe)])])
    if (pictures) await Promise.all(pictures.map((b, i) => put(path.join(dir, 'references', `frame-${i + 1}.jpg`), b)))
    return this.find(id)
  }
  async remove(id: unknown) { const s = await this.find(id); if (!s.mine) throw new EditError('That style comes with the app, so it can\'t be deleted.'); await rm(path.join(STYLE_DIR, s.id), { recursive: true, force: true }); await this.load() }

  /** The edits that dress a project in a style. With `restyle`, text and captions made before also start following it. */
  apply(p: Project, s: SavedStyle | null, restyle: boolean): Edit[] {
    if (!s) return [{ op: 'set_project', patch: { style: null } }]
    const big = Math.min(p.settings.width, p.settings.height) * 0.075
    return [{ op: 'set_project', patch: { style: { id: s.id, name: s.name, tokens: s.tokens }, look: s.tokens.look, loudness: s.audio.loudness } },
      ...p.audio.filter(c => c.duck > 0 && c.duck !== s.audio.duck).map((c): Edit => ({ op: 'update_audio', id: c.id, patch: { duck: s.audio.duck } })),
      ...(restyle ? p.layers.flatMap((l): Edit[] => l.type === 'captions' && !l.styled ? [{ op: 'update_layer', id: l.id, patch: { styled: true } }] : l.type === 'text' && !l.role ? [{ op: 'update_layer', id: l.id, patch: { role: l.background !== 'transparent' ? 'callout' : l.size >= big ? 'heading' : 'body' } }] : []) : [])]
  }
  /** What a project looks like, as a style: the colors, letters and pace it already uses most. */
  static of(p: Project): { tokens: Tokens; audio: StyleSound; pace: number } {
    const now = p.settings.style ? tokensOf(p) : PLAIN, hex = (c: unknown) => typeof c === 'string' && /^#[0-9a-f]{6}/i.test(c) ? c.slice(0, 7).toLowerCase() : ''
    const texts = p.layers.filter(l => l.type === 'text' && !l.role).sort((a, b) => ('size' in b ? Number(b.size) : 0) - ('size' in a ? Number(a.size) : 0)) as Extract<Project['layers'][number], { type: 'text' }>[], cap = p.layers.find(l => l.type === 'captions'), box = texts.find(t => hex(t.background)), shapes = p.layers.filter(l => l.type === 'shape')
    const plain = (f: string | undefined, d: Tokens['headingFont']) => f === 'sans' || f === 'mono' || f === 'serif' || f === 'poster' ? f : d, pick = (...c: string[]) => c.find(Boolean)!
    const accent = pick(hex(cap?.type === 'captions' && !cap.styled ? cap.activeColor : ''), hex(shapes[0]?.stroke), hex(box?.background), now.colors.accent), enters = p.layers.map(l => l.enter.preset).filter(e => e !== 'none' && e !== 'style')
    const common = enters.sort((a, b) => enters.filter(x => x === b).length - enters.filter(x => x === a).length)[0], starts = new Set([...p.layers.map(l => l.start), ...p.camera.map(c => c.at)].map(t => Math.round(t * 2) / 2).filter(t => t < p.settings.duration))
    const tokens = tokensSchema.parse({ ...now, colors: { primary: pick(hex(shapes.find(s => hex(s.fill))?.fill), hex(p.settings.background.colors[1]), now.colors.primary), accent, bg: pick(hex(p.settings.background.colors[0]), now.colors.bg), text: pick(hex(texts[0]?.color), now.colors.text) },
      headingFont: plain(texts[0]?.font, now.headingFont), bodyFont: plain(texts.at(-1)?.font, now.bodyFont),
      captions: cap?.type === 'captions' && !cap.styled ? { ...now.captions, look: cap.look, font: plain(cap.font, now.captions.font), color: cap.color, activeColor: hex(cap.activeColor) === accent ? '$accent' : cap.activeColor, outline: cap.outline, background: cap.background, uppercase: cap.uppercase, ...(p.settings.height > p.settings.width ? { tallSize: cap.size, tallPerCaption: cap.perCaption } : { size: cap.size, perCaption: cap.perCaption }) } : now.captions,
      callout: box ? { color: box.color, background: hex(box.background) === accent ? '$accent' : box.background, radius: box.radius, padding: box.padding } : now.callout,
      motion: { ...now.motion, transition: common ?? now.motion.transition, maxZoom: Math.max(0, ...p.camera.map(c => c.zoom)) || now.motion.maxZoom }, look: p.settings.look })
    return { tokens, audio: styleSoundSchema.parse({ loudness: p.settings.loudness, duck: p.audio.find(c => c.duck > 0)?.duck ?? 14 }), pace: Math.round(p.settings.duration / Math.max(1, starts.size) * 10) / 10 }
  }
}

/** Characters: each is a folder with character.json and any pictures it wears. An outfit keeps only what differs from its base. */
export class Characters {
  list: SavedCharacter[] = CHARACTERS
  async load() {
    type Raw = { id: string; name: string; base: string; cast: Record<string, unknown>; files: Record<string, string> }
    const raw = (await Promise.all((await folders(CHARACTER_DIR)).map(async (id): Promise<Raw | null> => { try { const j = await json(path.join(CHARACTER_DIR, id, 'character.json')); return { id, name: String(j.name ?? id).slice(0, 80), base: String(j.base ?? ''), cast: (j.cast ?? {}) as Record<string, unknown>, files: (j.files ?? {}) as Record<string, string> } } catch { return null } }))).filter(c => c !== null)
    const full = (c: Raw, deep = 0): Record<string, unknown> => { const b = c.base && deep < 5 ? raw.find(x => x.id === c.base) : undefined, base = b ? full(b, deep + 1) : CHARACTERS.find(x => x.id === c.base)?.cast ?? {}; return { ...base, ...c.cast, wear: Object.fromEntries(Object.entries({ ...(base as { wear?: object }).wear, ...(c.cast.wear as object) }).filter(([, v]) => v)) } }
    const mine = raw.flatMap((c): SavedCharacter[] => { const r = castSchema.safeParse({ ...full(c), name: c.name }); return r.success ? [{ id: c.id, name: c.name, base: c.base, cast: r.data, files: c.files, mine: true }] : [] })
    this.list = [...mine.sort((a, b) => a.name.localeCompare(b.name)), ...CHARACTERS]
    return this.list
  }
  async find(id: unknown) { const c = (await this.load()).find(c => c.id === id || c.name.toLowerCase() === String(id).toLowerCase()); if (!c) throw new EditError(`There is no character "${String(id)}". list_characters shows them.`); return c }
  /** `file` finds the picture behind something worn, so it is kept with the character. */
  async save(o: { id?: string; name: string; base: string; cast: Cast }, file: (assetId: string) => string | null) {
    const mine = o.id && ID.test(o.id) && !CHARACTERS.some(c => c.id === o.id) ? o.id : slug(o.name), dir = path.join(CHARACTER_DIR, mine), base = o.base && o.base !== mine ? (await this.load()).find(c => c.id === o.base) : undefined, files: Record<string, string> = {}
    await mkdir(dir, { recursive: true })
    for (const [slot, w] of Object.entries(o.cast.wear)) if (w?.assetId) { const from = file(w.assetId); if (!from) continue; const name = `${slot}${path.extname(from).toLowerCase()}`; if (path.resolve(from) !== path.join(dir, name)) await copyFile(from, path.join(dir, name)); files[slot] = name }
    const cast = { ...o.cast, name: o.name } as Record<string, unknown>, same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    const kept = base ? { ...Object.fromEntries(Object.entries(cast).filter(([k, v]) => k !== 'wear' && !same(v, base.cast[k as keyof Cast]))), wear: Object.fromEntries([...new Set([...Object.keys(base.cast.wear), ...Object.keys(o.cast.wear)])].filter(k => !same(base.cast.wear[k as 'hair'], o.cast.wear[k as 'hair'])).map(k => [k, o.cast.wear[k as 'hair'] ?? null])) } : cast
    await put(path.join(dir, 'character.json'), pretty({ name: o.name, base: base?.id ?? '', cast: kept, files }))
    return this.find(mine)
  }
  async remove(id: unknown) {
    const c = await this.find(id)
    if (!c.mine) throw new EditError('That character comes with the app, so it can\'t be deleted.')
    // Its outfits stop being variations and become whole.
    for (const o of this.list.filter(x => x.mine && x.base === c.id)) await put(path.join(CHARACTER_DIR, o.id, 'character.json'), pretty({ name: o.name, base: '', cast: o.cast, files: o.files }))
    await rm(path.join(CHARACTER_DIR, c.id), { recursive: true, force: true }); await this.load()
  }
  /** Its look, ready for a project: pictures it wears are brought into the project first. */
  async ready(c: SavedCharacter, bring: (file: string, name: string) => Promise<string>): Promise<Cast> {
    const wear = { ...c.cast.wear }
    for (const [slot, name] of Object.entries(c.files)) { const w = wear[slot as 'hair']; if (w && name && path.basename(name) === name) wear[slot as 'hair'] = { ...w, assetId: await bring(path.join(CHARACTER_DIR, c.id, name), `${c.name} ${slot}${path.extname(name)}`).catch(() => '') } }
    for (const [slot, w] of Object.entries(wear)) if (w && !w.item && !w.assetId) delete wear[slot as 'hair']
    return { ...c.cast, wear }
  }
}
