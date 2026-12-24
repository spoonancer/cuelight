import type { Grade, Layer, LayerOf, Project } from './schema.ts'
import { backTo, type Fx, type Lut } from './fx.ts'
import { fileAt } from './ramp.ts'
import { resolve, tokensOf } from './style.ts'
import { alongPath, actionsOf, cameraAt, clamp, easing, endOf, hash, isLive, lerp, noise, poseAt, typed, valueAt, type CameraState, type Pose } from './motion.ts'

import { between, groups, type Word } from './words.ts'

type Ctx = CanvasRenderingContext2D
export type Picture = { source: CanvasImageSource; width: number; height: number }
/** What differs between the browser and Node. Everything else is shared, so the preview and the export match. */
export type Env = {
  picture(assetId: string): Picture | null
  /** The video frame a layer shows at a given second of its file. */
  frame(layer: LayerOf<'video'>, time: number): Picture | null
  /** A cleared canvas for compositing. The slot lets the same one be reused every frame. */
  scratch(slot: string, w: number, h: number): Ctx
  /** An imported color table, once it has been read. */
  lut(assetId: string): Lut | null
  /** Works on every pixel of a canvas. The result has its first pixel at x and y of the picture handed back, and lasts until the next call. */
  fx(src: Ctx, fx: Fx): { source: CanvasImageSource; x: number; y: number }
  /** A 3D scene, or null where it can't be drawn or isn't loaded yet. */
  stage(layer: LayerOf<'stage'>, o: Pose, turn: { orbit: number; tilt: number }, w: number, h: number, flat: (id: string) => Flat | null): Picture | null
  /** What a plugin draws: a picture, or why there is none. `input` is what an effect works on, and may only be read before this returns. */
  plugin(job: PluginJob, input?: Ctx): Picture | 'waiting' | 'missing' | 'broken'
}
/** One picture asked of a plugin. It says everything the plugin gets to know, so the same job always gives the same picture. */
export type PluginJob = {
  /** The layer, and which of its effects this is. */
  slot: string; use: string; props: Record<string, unknown>
  /** Size in stage pixels, and in the pixels of the finished picture. */
  w: number; h: number; pw: number; ph: number
  time: number; duration: number; /** 0 to 1: through the layer, or for something arriving or leaving, how much of it is there. */ progress: number
  fps: number; seed: number; stage: { w: number; h: number }; style: Record<'primary' | 'accent' | 'bg' | 'text', string>
  /** For an effect: where its layer is in the picture. */
  box?: Bounds
  project: Project
}
/** A layer drawn by itself for use on a surface, without its place on the stage. */
export type Flat = { canvas: Ctx; w: number; h: number }

const FAMILY = { sans: 'CL Sans', mono: 'CL Mono', serif: 'CL Serif', poster: 'CL Poster', heading: 'CL Sans', body: 'CL Sans' }
export function font(kind: keyof typeof FAMILY, size: number, weight: 400 | 600 | 800 = 400) {
  const w = kind === 'serif' || kind === 'poster' ? 400 : kind === 'mono' && weight === 600 ? 800 : weight
  return `${size}px "${FAMILY[kind]} ${w === 400 ? 'Regular' : w === 600 ? 'Semibold' : 'Heavy'}", system-ui, sans-serif`
}

const widths = new Map<string, number>()
function width(ctx: Ctx, s: string) {
  const key = ctx.font + (ctx.letterSpacing || '') + '\n' + s
  let w = widths.get(key)
  if (w === undefined) {
    if (widths.size > 20000) widths.clear()
    widths.set(key, w = ctx.measureText(s).width)
  }
  return w
}

/** The first `n` letters, without ever cutting an emoji in half. */
export const whole = (s: string, n: number) => s.slice(0, n > 0 && n < s.length && (s.charCodeAt(n - 1) & 0xfc00) === 0xd800 ? n - 1 : n)
export function wrap(ctx: Ctx, text: string, max: number): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    if (max <= 0 || width(ctx, para) <= max) { out.push(para); continue }
    let line = ''
    for (let word of para.split(' ')) {
      const next = line ? line + ' ' + word : word
      if (width(ctx, next) <= max) { line = next; continue }
      if (line) out.push(line)
      for (let one = 1; word.length > (one = word.codePointAt(0)! > 0xffff ? 2 : 1) && width(ctx, word) > max;) {
        let n = word.length - 1
        while (n > one && width(ctx, whole(word, n)) > max) n--
        n = Math.max(one, whole(word, n).length)
        out.push(word.slice(0, n)); word = word.slice(n)
      }
      line = word
    }
    out.push(line)
  }
  return out
}
function fit(ctx: Ctx, s: string, max: number) {
  if (width(ctx, s) <= max) return s
  while (s.length && width(ctx, s + '…') > max) s = whole(s, s.length - 1)
  return s + '…'
}
function box(ctx: Ctx, x: number, y: number, w: number, h: number, r: number | number[]) {
  ctx.beginPath()
  const m = Math.max(0, Math.min(w, h) / 2)
  ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), Array.isArray(r) ? r.map(v => Math.min(v, m)) : Math.min(r, m))
}
function shadow(ctx: Ctx, blur: number, y: number, alpha: number) {
  // Canvas shadows ignore the transform, so scale them by hand.
  const m = ctx.getTransform(), k = Math.hypot(m.a, m.b)
  ctx.shadowColor = `rgba(4,8,20,${alpha})`; ctx.shadowBlur = blur * k; ctx.shadowOffsetY = y * k
}
const noShadow = (ctx: Ctx) => { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0 }

function cover(ctx: Ctx, pic: Picture, x: number, y: number, w: number, h: number, mode: 'cover' | 'contain', fx = 0.5, fy = 0.5) {
  const k = (mode === 'cover' ? Math.max : Math.min)(w / pic.width, h / pic.height)
  const dw = pic.width * k, dh = pic.height * k
  ctx.drawImage(pic.source, x + (w - dw) * fx, y + (h - dh) * fy, dw, dh)
}
function missing(ctx: Ctx, w: number, h: number, label: string) {
  ctx.fillStyle = '#dfe4ee'; ctx.fillRect(-w / 2, -h / 2, w, h)
  ctx.fillStyle = '#5b6780'; ctx.font = font('sans', Math.min(32, w / 12), 600); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.fillText(label, 0, 0)
}

const TITLE = 48
type Skin = { bg: string; bar: string; line: string; ink: string; soft: string }
const SKIN: Record<'dark' | 'light', Skin> = {
  dark: { bg: '#161a24', bar: '#252b39', line: '#38405280', ink: '#eef1f7', soft: '#98a3b8' },
  light: { bg: '#ffffff', bar: '#e9ecf2', line: '#c8ceda', ink: '#1a2030', soft: '#667085' },
}

/** Draws an app window and leaves the context clipped to its body, with the origin at the body's top left. */
function windowFrame(ctx: Ctx, p: Project, w: number, h: number, title: string, skin: Skin) {
  const mac = p.settings.desktop.style === 'mac', r = mac ? 18 : 12
  const x = -w / 2, y = -h / 2
  ctx.save(); shadow(ctx, 70, 28, 0.42); ctx.fillStyle = skin.bg; box(ctx, x, y, w, h, r); ctx.fill(); ctx.restore()
  box(ctx, x, y, w, h, r); ctx.clip()
  ctx.fillStyle = skin.bar; ctx.fillRect(x, y, w, TITLE)
  ctx.fillStyle = skin.line; ctx.fillRect(x, y + TITLE - 1, w, 1)
  ctx.textBaseline = 'middle'; ctx.fillStyle = skin.soft; ctx.font = font('sans', 19, 600)
  if (mac) {
    ;['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x + 28 + i * 26, y + TITLE / 2, 8, 0, 7); ctx.fill() })
    ctx.fillStyle = skin.soft; ctx.textAlign = 'center'; ctx.fillText(fit(ctx, title, w - 240), 0, y + TITLE / 2 + 1)
  } else {
    ctx.textAlign = 'left'; ctx.fillText(fit(ctx, title, w - 220), x + 20, y + TITLE / 2 + 1)
    ctx.strokeStyle = skin.soft; ctx.lineWidth = 1.8; ctx.beginPath()
    const cy = y + TITLE / 2, rx = x + w
    ctx.moveTo(rx - 132, cy); ctx.lineTo(rx - 118, cy); ctx.rect(rx - 84, cy - 6.5, 13, 13)
    ctx.moveTo(rx - 36, cy - 7); ctx.lineTo(rx - 22, cy + 7); ctx.moveTo(rx - 22, cy - 7); ctx.lineTo(rx - 36, cy + 7); ctx.stroke()
  }
  ctx.textAlign = 'left'
  ctx.translate(x, y + TITLE)
}

export const revealSpeed = (l: LayerOf<'text'>) => l.revealSpeed || { none: 1, type: 18, words: 5, letters: 24, lines: 2 }[l.reveal]

function textLayout(ctx: Ctx, l: LayerOf<'text'>) {
  ctx.font = font(l.font, l.size, l.weight)
  ctx.letterSpacing = `${l.letterSpacing}px`
  const lines = wrap(ctx, l.text, l.maxWidth), lh = l.size * l.lineHeight
  const lineW = lines.map(s => width(ctx, s))
  return { lines, lineW, lh, w: Math.max(1, ...lineW), h: lh * lines.length }
}

function drawText(ctx: Ctx, _env: Env, p: Project, l: LayerOf<'text'>, o: Pose) {
  const { lines, lineW, lh, w, h } = textLayout(ctx, l)
  const speed = revealSpeed(l)
  if (l.background !== 'transparent') {
    ctx.save(); if (l.shadow) shadow(ctx, 40, 14, 0.35)
    ctx.fillStyle = l.background; box(ctx, -w / 2 - l.padding, -h / 2 - l.padding, w + l.padding * 2, h + l.padding * 2, l.radius); ctx.fill(); ctx.restore()
  } else if (l.shadow) shadow(ctx, l.size * 0.25, l.size * 0.05, 0.5)
  ctx.fillStyle = l.color; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'
  const alpha = ctx.globalAlpha
  let unit = 0, chars = l.reveal === 'type' ? typed(l.text, o.time, speed, p.settings.seed ^ hash(l.id)) : Infinity
  const typing = l.reveal === 'type'
  lines.forEach((line, i) => {
    const x0 = l.align === 'left' ? -w / 2 : l.align === 'right' ? w / 2 - lineW[i] : -lineW[i] / 2
    const y = -h / 2 + lh * (i + 0.5)
    if (l.reveal === 'none') { ctx.fillText(line, x0, y); return }
    if (typing) {
      const shown = whole(line, Math.max(0, chars))
      ctx.fillText(shown, x0, y)
      const here = chars >= 0 && (chars <= line.length || i === lines.length - 1)
      const done = o.time - l.text.length / speed
      if (here && done < 0.8 && (done < 0 || Math.floor(o.time * 2.4) % 2 === 0)) ctx.fillRect(x0 + width(ctx, shown) + l.size * 0.06, y - l.size * 0.42, Math.max(2, l.size * 0.055), l.size * 0.84)
      chars -= line.length + 1
      return
    }
    const parts = l.reveal === 'lines' ? [line] : l.reveal === 'words' ? line.split(/(?<= )/) : [...line]
    let before = ''
    for (const part of parts) {
      const q = clamp((o.time - unit / speed) / 0.38)
      if (q > 0) {
        const e = easing('out', q)
        ctx.globalAlpha = alpha * clamp(q * 2)
        ctx.fillText(part, x0 + width(ctx, before), y + (1 - e) * l.size * 0.45)
      }
      before += part
      if (l.reveal !== 'letters' || part !== ' ') unit++
    }
  })
  ctx.globalAlpha = alpha; ctx.letterSpacing = '0px'; noShadow(ctx)
}

const captionGroups = new WeakMap<Word[], Map<number, Word[][]>>()
/** The caption on screen at a moment, laid out in lines. It stays a little after its last word unless the next one begins. */
function captionAt(ctx: Ctx, l: LayerOf<'captions'>, t: number) {
  let sizes = captionGroups.get(l.words); if (!sizes) captionGroups.set(l.words, sizes = new Map())
  let all = sizes.get(l.perCaption); if (!all) sizes.set(l.perCaption, all = groups(l.words, l.perCaption))
  let lo = 0, hi = all.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid][0].start <= t) lo = mid + 1; else hi = mid }
  const g = all[lo - 1]
  if (!g || t > g.at(-1)!.end + 0.5) return null
  ctx.font = font(l.font, l.size, l.weight); ctx.letterSpacing = '0px'
  const lines: { w: number; words: { text: string; x: number; w: number; word: Word }[] }[] = [{ w: 0, words: [] }]
  for (const word of g) {
    const text = l.uppercase ? word.text.toUpperCase() : word.text, w = width(ctx, text); let line = lines.at(-1)!
    const prev = line.words.at(-1), gap = prev ? width(ctx, between(prev.text, text) || '\u200b') * (between(prev.text, text) ? 1 : 0) : 0
    if (prev && line.w + gap + w > l.maxWidth) { line = { w, words: [{ text, x: 0, w, word }] }; lines.push(line) } else { line.words.push({ text, x: line.w + gap, w, word }); line.w += gap + w }
  }
  return { lines, now: g.findLast(w => w.start <= t)!, w: Math.max(...lines.map(x => x.w)), h: lines.length * l.size * 1.22 }
}
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
function drawCaptions(ctx: Ctx, l: LayerOf<'captions'>, o: Pose) {
  const c = captionAt(ctx, l, o.time)
  if (!c) return
  const lh = l.size * 1.22, loud = new Set(l.emphasis.map(plain)), pad = l.size * 0.32
  if (l.background !== 'transparent') { ctx.fillStyle = l.background; box(ctx, -c.w / 2 - pad, -c.h / 2 - pad * 0.5, c.w + pad * 2, c.h + pad, l.size * 0.22); ctx.fill() }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'
  c.lines.forEach((line, i) => {
    const y = -c.h / 2 + lh * (i + 0.5)
    // The word being said goes last, so a larger one or its box isn't covered by its neighbors.
    for (const w of [...line.words].sort((a, b) => +(a.word === c.now) - +(b.word === c.now))) {
      const strong = loud.has(plain(w.word.text)), said = l.look !== 'plain' && w.word === c.now, on = said || strong, since = o.time - w.word.start, x = -line.w / 2 + w.x + w.w / 2, q = easing('out', clamp((o.time - w.word.start) / 0.12))
      ctx.save(); ctx.translate(x, y)
      if (on && l.look === 'pop') ctx.scale(1 + 0.12 * q, 1 + 0.12 * q)
      if (said && l.look === 'spring') { const k = 1 + 0.16 * easing('spring', clamp(since / 0.42)); ctx.translate(0, -l.size * 0.05 * easing('spring', clamp(since / 0.42))); ctx.scale(k, k) }
      if (said && l.look === 'shake') { const k = Math.max(0, 1 - since / 0.35), n = Math.floor(o.time * 30); ctx.translate(noise(7, n) * l.size * 0.07 * k, noise(8, n) * l.size * 0.07 * k); ctx.rotate(noise(9, n) * 0.07 * k); ctx.scale(1.12, 1.12) }
      if (strong) { const k = 1 + 0.2 * easing('spring', clamp(since / 0.4)); ctx.scale(k, k) }
      if (said && l.look === 'box') { ctx.fillStyle = l.activeColor; box(ctx, -w.w / 2 - pad * 0.55, -lh * 0.47, w.w + pad * 1.1, lh * 0.94, l.size * 0.18); ctx.fill() }
      if (l.outline) { ctx.strokeStyle = '#000000'; ctx.lineWidth = l.outline * 2; ctx.strokeText(w.text, 0, 0) }
      ctx.fillStyle = on && (l.look !== 'box' || !said) ? l.activeColor : l.color; ctx.fillText(w.text, 0, 0); ctx.restore()
    }
  })
  ctx.textAlign = 'left'
}

function drawImage(ctx: Ctx, env: Env, _p: Project, l: LayerOf<'image'>, o: Pose) {
  const pic = env.picture(l.assetId)
  if (!pic) return missing(ctx, o.w, o.h, l.assetId ? 'Image not found' : 'No image chosen')
  let w = o.w, h = o.h
  if (l.fit === 'contain') { const k = Math.min(w / pic.width, h / pic.height); w = pic.width * k; h = pic.height * k }
  if (l.shadow) { ctx.save(); shadow(ctx, 60, 22, 0.4); ctx.fillStyle = '#10141f'; box(ctx, -w / 2 + 1, -h / 2 + 1, w - 2, h - 2, l.radius); ctx.fill(); ctx.restore() }
  if (l.radius || l.fit === 'cover') { box(ctx, -w / 2, -h / 2, w, h, l.radius); ctx.clip() }
  cover(ctx, pic, -w / 2, -h / 2, w, h, 'cover')
}

function drawVideo(ctx: Ctx, env: Env, p: Project, l: LayerOf<'video'>, o: Pose) {
  const pic = env.frame(l, fileAt(l, o.time)), framed = l.look === 'window'
  if (framed) windowFrame(ctx, p, o.w, o.h, l.title, SKIN.dark)
  else {
    if (!l.key) { ctx.save(); shadow(ctx, 60, 22, 0.4); ctx.fillStyle = '#000000'; box(ctx, -o.w / 2, -o.h / 2, o.w, o.h, l.radius); ctx.fill(); ctx.restore() }
    box(ctx, -o.w / 2, -o.h / 2, o.w, o.h, l.radius); ctx.clip(); ctx.translate(-o.w / 2, -o.h / 2)
  }
  const h = o.h - (framed ? TITLE : 0)
  if (pic) { const c = l.fit === 'cover'; cover(ctx, pic, 0, 0, o.w, h, l.fit, c ? o.focusX : 0.5, c ? o.focusY : 0.5) }
  else { ctx.fillStyle = '#0d1018'; ctx.fillRect(0, 0, o.w, h); ctx.fillStyle = '#98a3b8'; ctx.font = font('sans', 26, 600); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(l.assetId ? 'Loading video' : 'No video chosen', o.w / 2, h / 2) }
  if (l.look === 'webcam') {
    const s = Math.floor(o.time), stamp = `REC ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
    ctx.font = font('mono', 22, 800); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(8,12,22,.62)'; box(ctx, 18, 18, 172, 40, 20); ctx.fill()
    ctx.fillStyle = s % 2 ? '#ff4d4f66' : '#ff4d4f'; ctx.beginPath(); ctx.arc(40, 38, 7, 0, 7); ctx.fill(); ctx.fillStyle = '#ffffff'; ctx.fillText(stamp, 56, 39)
  }
}

/** When each terminal line starts and finishes, in the layer's own time. */
export function terminalTiming(l: LayerOf<'terminal'>) {
  let t = 0
  return l.lines.map(line => {
    const from = t += line.delay
    if (line.kind === 'command') t += line.text.length / l.typingSpeed + 0.2
    return { from, to: t }
  })
}
function drawTerminal(ctx: Ctx, _e: Env, p: Project, l: LayerOf<'terminal'>, o: Pose) {
  const skin = SKIN[l.theme], dark = l.theme === 'dark'
  windowFrame(ctx, p, o.w, o.h, l.title, skin)
  const ink = { command: skin.ink, output: dark ? '#c4ccdb' : '#3b465c', success: dark ? '#6fdc9a' : '#12804a', error: dark ? '#ff8585' : '#c62f3b', dim: skin.soft }
  const lh = l.fontSize * 1.5, pad = 28, cw = (ctx.font = font('mono', l.fontSize), width(ctx, 'M'))
  const cols = Math.max(4, Math.floor((o.w - pad * 2) / cw))
  const rows: { s: string; color: string; prompt: number }[] = []
  const timing = terminalTiming(l), seed = p.settings.seed ^ hash(l.id)
  let caret: { row: number; col: number } | null = null
  const push = (s: string, color: string, prompt = 0) => {
    for (const para of s.split('\n')) {
      let rest = para
      do { const s = whole(rest, cols); rows.push({ s, color, prompt }); rest = rest.slice(s.length); prompt = Math.max(0, prompt - cols) } while (rest)
    }
  }
  const lead = l.prompt + ' '
  let idle = true
  l.lines.forEach((line, i) => {
    const { from, to } = timing[i]
    if (line.kind === 'command') {
      // The prompt waits on screen before its command is typed.
      if (o.time < from - line.delay) return
      const n = typed(line.text, o.time - from, l.typingSpeed, seed + i)
      push(lead + whole(line.text, n), ink.command, lead.length)
      if (o.time < to) { const last = rows[rows.length - 1]; caret = { row: rows.length - 1, col: last.s.length }; idle = false }
    } else if (o.time >= from) push(line.text, ink[line.kind])
    else idle = false
  })
  if (idle && o.time >= (timing.at(-1)?.to ?? 0)) { push(lead, ink.command, lead.length); caret = { row: rows.length - 1, col: lead.length } }
  const fits = Math.max(1, Math.floor((o.h - TITLE - pad * 1.4) / lh)), skip = Math.max(0, rows.length - fits)
  ctx.textBaseline = 'middle'
  rows.slice(skip).forEach((r, i) => {
    const y = pad * 0.7 + lh * (i + 0.5)
    ctx.font = font('mono', l.fontSize)
    if (r.prompt) { ctx.fillStyle = dark ? '#7fb2ff' : '#1f5fd0'; ctx.fillText(r.s.slice(0, r.prompt), pad, y) }
    ctx.fillStyle = r.color; ctx.fillText(r.s.slice(r.prompt), pad + Math.min(r.prompt, r.s.length) * cw, y)
  })
  const c = caret as { row: number; col: number } | null
  if (c && c.row >= skip && (!idle || Math.floor(o.time * 2) % 2 === 0)) {
    ctx.fillStyle = skin.ink; ctx.fillRect(pad + c.col * cw, pad * 0.7 + lh * (c.row - skip + 0.5) - l.fontSize * 0.58, cw * 0.9, l.fontSize * 1.16)
  }
}

export const pageLoadsAt = (l: LayerOf<'browser'>) => l.typeUrl ? 0.4 + l.url.length / 20 + 0.45 : 0
function drawBrowser(ctx: Ctx, env: Env, p: Project, l: LayerOf<'browser'>, o: Pose) {
  const skin = SKIN[l.theme], W = o.w, load = pageLoadsAt(l), ready = o.time >= load
  windowFrame(ctx, p, W, o.h, ready ? l.tab : 'New tab', skin)
  const bar = 60
  ctx.fillStyle = skin.bar; ctx.fillRect(0, 0, W, bar)
  ctx.strokeStyle = skin.soft; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath()
  ctx.moveTo(35, 21); ctx.lineTo(27, 29); ctx.lineTo(35, 37); ctx.moveTo(63, 21); ctx.lineTo(71, 29); ctx.lineTo(63, 37); ctx.stroke()
  ctx.fillStyle = l.theme === 'light' ? '#ffffff' : '#161a24'; box(ctx, 100, 9, W - 130, 42, 21); ctx.fill()
  const url = l.typeUrl ? whole(l.url, typed(l.url, o.time - 0.4, 20, p.settings.seed ^ hash(l.id))) : l.url
  ctx.font = font('sans', 21); ctx.fillStyle = skin.ink; ctx.textBaseline = 'middle'
  const shownUrl = fit(ctx, url, W - 190)
  ctx.fillText(shownUrl, 124, 31)
  if (!ready && Math.floor(o.time * 2.4) % 2 === 0) ctx.fillRect(126 + width(ctx, shownUrl), 19, 2, 22)
  ctx.fillStyle = skin.line; ctx.fillRect(0, bar - 1, W, 1)
  if (!ready) {
    const q = clamp((o.time - load + 0.45) / 0.45)
    if (q > 0) { ctx.fillStyle = '#2f7cf6'; ctx.fillRect(0, bar - 4, W * q, 4) }
    return
  }
  const top = bar, viewH = o.h - TITLE - top
  ctx.beginPath(); ctx.rect(0, top, W, viewH); ctx.clip()
  const pad = Math.max(28, W * 0.06), inner = W - pad * 2, fs = l.fontSize
  let y = top + pad * 0.8 - o.scroll
  if (l.typeUrl) ctx.globalAlpha *= clamp((o.time - load) / 0.25)
  for (const b of l.blocks) {
    switch (b.kind) {
      case 'heading': case 'text': {
        const size = b.kind === 'heading' ? fs * 1.9 : fs, lh = size * (b.kind === 'heading' ? 1.18 : 1.5)
        ctx.font = font('sans', size, b.kind === 'heading' ? 800 : 400); ctx.fillStyle = b.color ?? (b.kind === 'heading' ? skin.ink : l.theme === 'light' ? '#3d475a' : '#c4ccdb')
        for (const line of wrap(ctx, b.text, inner)) { ctx.fillText(line, pad, y + lh / 2); y += lh }
        y += fs * 0.7; break
      }
      case 'image': {
        const pic = env.picture(b.assetId), h = b.height || (pic ? inner * pic.height / pic.width : inner * 0.5)
        ctx.save(); box(ctx, pad, y, inner, h, 14); ctx.clip()
        if (pic) cover(ctx, pic, pad, y, inner, h, 'cover'); else { ctx.fillStyle = skin.bar; ctx.fillRect(pad, y, inner, h) }
        ctx.restore(); y += h + fs; break
      }
      case 'button': {
        ctx.font = font('sans', fs, 600); const w = width(ctx, b.text) + fs * 2, h = fs * 2.2
        ctx.fillStyle = b.color ?? '#2f7cf6'; box(ctx, pad, y, w, h, h / 2); ctx.fill()
        ctx.fillStyle = '#ffffff'; ctx.fillText(b.text, pad + fs, y + h / 2 + 1); y += h + fs; break
      }
      case 'divider': ctx.fillStyle = skin.line; ctx.fillRect(pad, y + fs * 0.4, inner, 2); y += fs * 1.2; break
      case 'space': y += b.height || fs * 2; break
    }
  }
}

export function chatTiming(l: LayerOf<'chat'>) {
  let t = 0
  return l.messages.map(m => { const dots = t += m.delay; t += m.typing; return { dots, at: t } })
}
function drawChat(ctx: Ctx, _e: Env, p: Project, l: LayerOf<'chat'>, o: Pose) {
  const skin = SKIN[l.theme], W = o.w, fs = l.fontSize
  windowFrame(ctx, p, W, o.h, '', skin)
  const head = fs * 2.9
  ctx.fillStyle = skin.bar; ctx.fillRect(0, 0, W, head); ctx.fillStyle = skin.line; ctx.fillRect(0, head - 1, W, 1)
  ctx.fillStyle = l.accent; ctx.beginPath(); ctx.arc(28 + fs * 0.85, head / 2, fs * 0.85, 0, 7); ctx.fill()
  ctx.fillStyle = '#ffffff'; ctx.font = font('sans', fs * 0.85, 800); ctx.textAlign = 'center'; ctx.fillText(([...l.contact][0] ?? '?').toUpperCase(), 28 + fs * 0.85, head / 2 + 1)
  ctx.textAlign = 'left'; ctx.fillStyle = skin.ink; ctx.font = font('sans', fs, 600); ctx.fillText(fit(ctx, l.contact, W - fs * 4), 28 + fs * 2.2, head / 2 + 1)

  const viewH = o.h - TITLE - head, padX = fs * 0.75, lh = fs * 1.32, max = W * 0.74 - padX * 2
  ctx.beginPath(); ctx.rect(0, head, W, viewH); ctx.clip()
  const timing = chatTiming(l)
  const items = l.messages.flatMap((m, i) => {
    const { dots, at } = timing[i], shown = o.time >= at
    if (!shown && (m.typing <= 0 || o.time < dots)) return []
    ctx.font = font('sans', fs)
    const lines = shown ? wrap(ctx, m.text, max) : ['']
    const w = shown ? Math.max(...lines.map(s => width(ctx, s))) + padX * 2 : fs * 3.2, h = lines.length * lh + fs * 0.7
    const gap = l.messages[i + 1]?.from === m.from ? fs * 0.25 : fs * 0.7
    const born = clamp((o.time - (m.typing > 0 ? dots : at)) / 0.3), pop = clamp((o.time - (shown ? at : dots)) / 0.35)
    return [{ m, shown, lines, w, h, gap, born: easing('out', born), pop: easing('spring', pop) }]
  })
  const total = items.reduce((s, it) => s + (it.h + it.gap) * it.born, fs)
  let y = head + fs * 0.8 - Math.max(0, total - viewH + fs * 0.4)
  for (const it of items) {
    const mine = it.m.from === 'me', x = mine ? W - 24 - it.w : 24
    ctx.save()
    ctx.translate(mine ? x + it.w : x, y + it.h); ctx.scale(lerp(0.7, 1, it.pop), lerp(0.7, 1, it.pop)); ctx.translate(mine ? -it.w : 0, -it.h)
    ctx.globalAlpha *= it.born
    ctx.fillStyle = mine ? l.accent : l.theme === 'light' ? '#e8ebf1' : '#2b3344'
    const r = fs * 0.72, tail = fs * 0.2
    box(ctx, 0, 0, it.w, it.h, mine ? [r, r, tail, r] : [r, r, r, tail]); ctx.fill()
    ctx.fillStyle = mine ? '#ffffff' : skin.ink
    if (it.shown) { ctx.font = font('sans', fs); it.lines.forEach((s, i) => ctx.fillText(s, padX, fs * 0.35 + lh * (i + 0.5) + 1)) }
    else for (let d = 0; d < 3; d++) {
      ctx.globalAlpha = 0.35 + 0.5 * Math.max(0, Math.sin(o.time * 7 - d * 0.9)); ctx.beginPath(); ctx.arc(it.w / 2 + (d - 1) * fs * 0.62, it.h / 2, fs * 0.18, 0, 7); ctx.fill()
    }
    ctx.restore()
    y += (it.h + it.gap) * it.born
  }
}

const TOKEN = /(\/\/.*|#(?![0-9a-fA-F]{3,8}\b).*|\/\*.*?\*\/)|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|\b(\d[\w.]*)\b|\b(abstract|as|async|await|break|case|catch|class|const|continue|def|default|del|do|elif|else|enum|except|export|extends|false|False|final|finally|fn|for|from|func|function|go|if|impl|import|in|interface|is|lambda|let|loop|match|mod|mut|new|nil|None|not|null|or|and|package|pass|private|pub|public|raise|return|self|static|struct|super|switch|this|throw|trait|true|True|try|type|typeof|use|using|var|void|while|with|yield)\b|([A-Za-z_]\w*)(?=\s*\()/g
function tokens(line: string, dark: boolean) {
  const c = dark ? ['#7d89a0', '#a5dc86', '#f5b06b', '#8fb8ff', '#e8c9ff'] : ['#7a8498', '#2d7d32', '#b45309', '#1d5fd1', '#7b2fb5']
  const out: { s: string; c: string | null }[] = []
  let last = 0
  for (const m of line.matchAll(TOKEN)) {
    if (m.index > last) out.push({ s: line.slice(last, m.index), c: null })
    out.push({ s: m[0], c: c[m.slice(1).findIndex(g => g !== undefined)] }); last = m.index + m[0].length
  }
  if (last < line.length) out.push({ s: line.slice(last), c: null })
  return out
}
function drawCode(ctx: Ctx, _e: Env, p: Project, l: LayerOf<'code'>, o: Pose) {
  const skin = SKIN[l.theme], dark = l.theme === 'dark', fs = l.fontSize, lh = fs * 1.55
  windowFrame(ctx, p, o.w, o.h, l.filename, skin)
  const source = l.code.replaceAll('\t', '  '), n = l.typingSpeed > 0 ? typed(source, o.time, l.typingSpeed, p.settings.seed ^ hash(l.id)) : source.length
  const lines = whole(source, n).split('\n')
  ctx.font = font('mono', fs)
  const cw = width(ctx, 'M'), gutter = cw * (String(source.split('\n').length).length + 2) + 14, viewH = o.h - TITLE - fs
  const follow = l.typingSpeed > 0 ? Math.max(0, lines.length * lh - viewH) : 0
  const alpha = ctx.globalAlpha
  lines.forEach((line, i) => {
    const y = fs * 0.6 + lh * (i + 0.5) - follow - o.scroll
    if (y < -lh || y > o.h) return
    const mark = l.diff && (line[0] === '+' || line[0] === '-') ? line[0] : ''
    if (mark) { ctx.globalAlpha = alpha; ctx.fillStyle = mark === '+' ? '#2fbf7133' : '#f0525233'; ctx.fillRect(0, y - lh / 2, o.w, lh) }
    ctx.globalAlpha = alpha * (l.highlight.length && !l.highlight.includes(i + 1) ? 0.3 : 1)
    ctx.fillStyle = skin.soft; ctx.textAlign = 'right'; ctx.fillText(String(i + 1), gutter - cw, y)
    ctx.textAlign = 'left'
    let x = gutter + 6
    for (const tk of tokens(line, dark)) { ctx.fillStyle = tk.c ?? skin.ink; ctx.fillText(tk.s, x, y); x += tk.s.length * cw }
    if (l.typingSpeed > 0 && i === lines.length - 1 && (n < source.length || Math.floor(o.time * 2) % 2 === 0)) { ctx.fillStyle = skin.ink; ctx.fillRect(x + 1, y - fs * 0.6, 3, fs * 1.2) }
  })
  ctx.globalAlpha = alpha
}

function notificationLayout(ctx: Ctx, l: LayerOf<'notification'>, w: number, h: number) {
  const fs = l.fontSize, pad = fs * 0.85, icon = fs * 2.5, tw = w - pad * 3 - icon
  ctx.font = font('sans', fs)
  const lines = l.body ? wrap(ctx, l.body, tw) : []
  return { fs, pad, icon, tw, lines, h: Math.max(h, pad * 2 + fs * 2.45 + lines.length * fs * 1.32) }
}
function drawNotification(ctx: Ctx, _e: Env, _p: Project, l: LayerOf<'notification'>, o: Pose) {
  const skin = SKIN[l.theme], { fs, pad, icon, tw, lines, h } = notificationLayout(ctx, l, o.w, o.h), x = -o.w / 2, y = -h / 2
  ctx.save(); shadow(ctx, 50, 18, 0.36); ctx.fillStyle = l.theme === 'light' ? '#f7f8fb' : '#262d3c'; box(ctx, x, y, o.w, h, fs * 0.95); ctx.fill(); ctx.restore()
  ctx.fillStyle = l.iconColor; box(ctx, x + pad, y + (h - icon) / 2, icon, icon, icon * 0.24); ctx.fill()
  ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = font('sans', icon * (l.icon.length > 1 ? 0.38 : 0.52), 800); ctx.fillText(l.icon, x + pad + icon / 2, y + h / 2 + 1)
  const tx = x + pad * 2 + icon, blockH = fs * 2.45 + lines.length * fs * 1.32
  let ty = y + (h - blockH) / 2 + fs * 0.5
  ctx.textAlign = 'left'; ctx.fillStyle = skin.soft; ctx.font = font('sans', fs * 0.76, 600); ctx.fillText(fit(ctx, l.app, tw), tx, ty)
  ty += fs * 1.2; ctx.fillStyle = skin.ink; ctx.font = font('sans', fs, 600); ctx.fillText(fit(ctx, l.title, tw), tx, ty)
  ctx.font = font('sans', fs)
  for (const s of lines) { ty += fs * 1.32; ctx.fillText(s, tx, ty) }
}

function drawShape(ctx: Ctx, _e: Env, _p: Project, l: LayerOf<'shape'>, o: Pose) {
  const { w, h } = o, q = l.draw > 0 ? easing('inOut', o.time / l.draw) : 1
  ctx.strokeStyle = l.stroke; ctx.lineWidth = l.strokeWidth; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  if (l.shape === 'line' || l.shape === 'arrow') {
    if (q <= 0 || !l.strokeWidth) return
    const end = -w / 2 + w * q, tip = Math.min(w * q, l.strokeWidth * 3.6)
    ctx.beginPath(); ctx.moveTo(-w / 2, 0); ctx.lineTo(end, 0)
    if (l.shape === 'arrow') { ctx.moveTo(end - tip, -tip * 0.8); ctx.lineTo(end, 0); ctx.lineTo(end - tip, tip * 0.8) }
    ctx.stroke(); return
  }
  const path = () => { if (l.shape === 'rect') box(ctx, -w / 2, -h / 2, w, h, l.radius); else { ctx.beginPath(); ctx.ellipse(0, 0, w / 2, h / 2, 0, -Math.PI / 2, Math.PI * 1.5) } }
  if (l.fill !== 'transparent') { path(); ctx.fillStyle = l.fill; const a = ctx.globalAlpha; ctx.globalAlpha = a * clamp(q * 1.5); ctx.fill(); ctx.globalAlpha = a }
  if (l.strokeWidth && l.stroke !== 'transparent' && q > 0) {
    path()
    if (q < 1) { const len = l.shape === 'rect' ? 2 * (w + h) : Math.PI * (1.5 * (w + h) / 2 - Math.sqrt(w * h) / 2) * 1.02; ctx.setLineDash([len * q, len * 2]) }
    ctx.stroke(); ctx.setLineDash([])
  }
}

function cursorAt(p: Project, l: LayerOf<'cursor'>, o: Pose) {
  const shift = l.start - l.trim, moves = (actionsOf(p).legs.get(l.id) ?? []).map(m => ({ ...m, at: m.at - shift }))
  const steps = (k: 'x' | 'y') => moves.map(m => ({ at: m.at, duration: m.duration, to: m[k], ease: m.even ? 'linear' as const : 'inOut' as const }))
  let x = valueAt(o.x, steps('x'), o.time), y = valueAt(o.y, steps('y'), o.time), press = 0
  const curve = alongPath({ x: o.x, y: o.y }, moves, o.time)
  if (curve) { x = curve.x; y = curve.y }
  let px = o.x, py = o.y
  const rings: { x: number; y: number; q: number }[] = []
  for (const m of moves) {
    const q = m.duration ? (o.time - m.at) / m.duration : 1
    if (q > 0 && q < 1 && !m.straight) { // hands move in shallow arcs
      const bow = Math.sin(easing('inOut', q) * Math.PI) * 0.06
      x += (m.y - py) * bow; y -= (m.x - px) * bow
    }
    const since = o.time - m.at - m.duration
    if (m.click && since > -0.08 && since < 0.12) press = 1 - Math.abs(since - 0.02) / 0.1
    if (m.click && since >= 0 && since < 0.5) rings.push({ x: m.x, y: m.y, q: since / 0.5 })
    px = m.x; py = m.y
  }
  // A recorded pointer stays on its recording, wherever that is moved to and whatever size it is.
  const on = l.over && p.layers.find(x => x.id === l.over!.id && x.type !== 'cursor')
  if (!on) return { x, y, press: clamp(press), rings, size: 1 }
  const f = l.over!, q = poseAt(p, on, o.time + shift), kx = q.w * q.scaleX / f.w, ky = q.h * q.scaleY / f.h, put = <T extends { x: number; y: number }>(v: T) => ({ ...v, x: q.x + (v.x - f.x) * kx, y: q.y + (v.y - f.y) * ky })
  return { ...put({ x, y }), press: clamp(press), rings: rings.map(put), size: kx }
}
function drawCursor(ctx: Ctx, p: Project, l: LayerOf<'cursor'>, o: Pose) {
  const c = cursorAt(p, l, o), k = l.size / 24 * o.scaleX * c.size
  for (const r of c.rings) {
    ctx.save(); ctx.globalAlpha *= (1 - r.q) * 0.9; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = l.size * 0.1; ctx.beginPath(); ctx.arc(r.x, r.y, l.size * (0.3 + easing('out', r.q) * 1.1), 0, 7); ctx.stroke(); ctx.restore()
  }
  ctx.translate(c.x, c.y); ctx.rotate(o.rotation * Math.PI / 180); ctx.scale(k * (1 - c.press * 0.18), k * (1 - c.press * 0.18))
  ctx.beginPath()
  const pts = l.style === 'arrow'
    ? [[0, 0], [0, 19], [4.6, 14.8], [7.6, 21.6], [10.6, 20.3], [7.7, 13.6], [14, 13.6]]
    : [[0, 0], [-2, 1.6], [-2, 11.5], [-5, 9.4], [-7, 11], [-2.4, 18.4], [-1, 21.5], [8.6, 21.5], [10.4, 16], [10.4, 8.6], [8, 7.6], [2, 6.4], [2, 1.6]]
  pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath()
  ctx.save(); shadow(ctx, 5, 2, 0.45); ctx.lineJoin = 'round'; ctx.lineWidth = 2.6; ctx.strokeStyle = '#ffffff'; ctx.stroke(); ctx.restore()
  ctx.fillStyle = '#10131c'; ctx.fill()
}

function drawLayer(ctx: Ctx, env: Env, p: Project, l: Layer, o: Pose) {
  if (l.type === 'cursor') return drawCursor(ctx, p, l, o)
  put(ctx, o); drawHere(ctx, env, p, l, o)
}
function put(ctx: Ctx, o: Pose) {
  ctx.translate(o.x, o.y); ctx.rotate(o.rotation * Math.PI / 180)
  if (o.skew) ctx.transform(1, 0, o.skew, 1, 0, 0)
  ctx.scale(o.scaleX, o.scaleY)
}
/** Draws a layer around the origin. */
function drawHere(ctx: Ctx, env: Env, p: Project, l: Layer, o: Pose) {
  if (l.crop && !l.crop.feather) { const c = l.crop, s = sizeOf(ctx, env, l, o); ctx.beginPath(); ctx.rect(-s.w / 2 + s.w * c.left, -s.h / 2 + s.h * c.top, s.w * Math.max(0, 1 - c.left - c.right), s.h * Math.max(0, 1 - c.top - c.bottom)); ctx.clip() }
  switch (l.type) {
    case 'text': return drawText(ctx, env, p, l, o)
    case 'captions': return drawCaptions(ctx, l, o)
    case 'image': return drawImage(ctx, env, p, l, o)
    case 'video': return drawVideo(ctx, env, p, l, o)
    case 'terminal': return drawTerminal(ctx, env, p, l, o)
    case 'browser': return drawBrowser(ctx, env, p, l, o)
    case 'chat': return drawChat(ctx, env, p, l, o)
    case 'code': return drawCode(ctx, env, p, l, o)
    case 'notification': return drawNotification(ctx, env, p, l, o)
    case 'shape': return drawShape(ctx, env, p, l, o)
    case 'plugin': return drawPlugin(ctx, env, p, l, o)
    case 'stage': return drawStage(ctx, env, p, l, o)
  }
}

function drawBackground(ctx: Ctx, env: Env, p: Project, cam: CameraState) {
  const { width: W, height: H, background: b } = p.settings
  // The wallpaper sits far behind the windows, so it follows the camera only a little.
  const zoom = 1 + Math.max(0, cam.zoom - 1) * 0.12, k = 1.08 * zoom, room = (k - 1) / 2
  const dx = clamp((W / 2 - cam.x) * 0.12, -W * room, W * room), dy = clamp((H / 2 - cam.y) * 0.12, -H * room, H * room)
  ctx.save(); ctx.translate(W / 2 + dx, H / 2 + dy); ctx.scale(k, k)
  const a = b.angle * Math.PI / 180, r = (Math.abs(W * Math.cos(a)) + Math.abs(H * Math.sin(a))) / 2
  const g = ctx.createLinearGradient(-Math.cos(a) * r, -Math.sin(a) * r, Math.cos(a) * r, Math.sin(a) * r)
  b.colors.forEach((c, i) => g.addColorStop(b.colors.length > 1 ? i / (b.colors.length - 1) : 0, c))
  ctx.fillStyle = g; ctx.fillRect(-W / 2, -H / 2, W, H)
  const pic = b.assetId ? env.picture(b.assetId) : null
  if (pic) { ctx.beginPath(); ctx.rect(-W / 2, -H / 2, W, H); ctx.clip(); cover(ctx, pic, -W / 2, -H / 2, W, H, 'cover') }
  ctx.restore()
  if (b.dim) { ctx.fillStyle = `rgba(6,9,20,${b.dim})`; ctx.fillRect(0, 0, W, H) }
}

function drawBar(ctx: Ctx, p: Project) {
  const { width: W, height: H, desktop: d } = p.settings
  ctx.textBaseline = 'middle'
  if (d.style === 'mac') {
    ctx.fillStyle = 'rgba(14,20,38,.5)'; ctx.fillRect(0, 0, W, 38); ctx.fillStyle = '#ffffff'
    let x = 30; ctx.textAlign = 'left'
    for (const [i, s] of [d.app, 'File', 'Edit', 'View', 'Window', 'Help'].entries()) { ctx.font = font('sans', 19, i ? 400 : 800); ctx.fillText(s, x, 20); x += width(ctx, s) + 28 }
    ctx.textAlign = 'right'; ctx.font = font('sans', 19, 600); ctx.fillText(d.clock, W - 30, 20)
  } else {
    ctx.fillStyle = 'rgba(22,28,44,.86)'; ctx.fillRect(0, H - 60, W, 60)
    ;['#5aa2ff', '#ffc857', '#6fd6a8', '#f08a8a', '#b79bff'].forEach((c, i) => { ctx.fillStyle = c; box(ctx, W / 2 - 126 + i * 52, H - 47, 34, 34, 8); ctx.fill() })
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'right'; ctx.font = font('sans', 19); ctx.fillText(d.clock, W - 28, H - 29)
  }
  ctx.textAlign = 'left'
}

const BLEND: Record<Layer['blend'], GlobalCompositeOperation> = { normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', add: 'lighter', darken: 'darken', lighten: 'lighten', 'soft-light': 'soft-light', difference: 'difference' }
/** What the frame being drawn right now has in common for all its layers. */
let scene: { cam: CameraState; scale: number; flat: (id: string) => Flat | null } | null = null

const jobFor = (p: Project, l: Layer) => ({ duration: l.duration, fps: p.settings.fps, seed: p.settings.seed ^ hash(l.id), stage: { w: p.settings.width, h: p.settings.height }, style: tokensOf(p).colors, project: p })
function drawPlugin(ctx: Ctx, env: Env, p: Project, l: LayerOf<'plugin'>, o: Pose) {
  const m = ctx.getTransform(), k = Math.min(Math.hypot(m.a, m.b), 4096 / Math.max(o.w, o.h)), pw = Math.max(2, Math.round(o.w * k)), ph = Math.max(2, Math.round(o.h * k))
  const pic = env.plugin({ ...jobFor(p, l), slot: l.id, use: l.use, props: l.props, w: o.w, h: o.h, pw, ph, time: o.time, progress: clamp(o.time / l.duration) }, undefined)
  if (typeof pic === 'object') return ctx.drawImage(pic.source, -o.w / 2, -o.h / 2, o.w, o.h)
  if (pic !== 'waiting') missing(ctx, o.w, o.h, pic === 'missing' ? `Needs the plugin "${l.use.split('/')[0]}"` : `The plugin "${l.use.split('/')[0]}" ran into a problem`)
}
/** The effects of plugins that are at work on a layer right now, and how far each has come. */
function filtersAt(p: Project, l: Layer, t: number) {
  if (!l.filters.length || l.type === 'adjust') return []
  const since = t - l.start, left = endOf(p, l) - t
  return l.filters.flatMap((f, i) => f.when === 'always' ? [{ f, i, progress: clamp(since / l.duration) }] : (f.when === 'enter' ? since : left) < f.duration ? [{ f, i, progress: clamp((f.when === 'enter' ? since : left) / f.duration) }] : [])
}
export const usesPlugins = (p: Project, t?: number) => p.layers.some(l => !l.hidden && (l.type === 'plugin' || l.filters.length > 0) && (t === undefined || isLive(p, l, t)))

function drawStage(ctx: Ctx, env: Env, _p: Project, l: LayerOf<'stage'>, o: Pose) {
  const s = scene!, m = ctx.getTransform(), k = Math.hypot(m.a, m.b), w = Math.max(2, Math.min(4096, Math.round(o.w * k))), h = Math.max(2, Math.round(w * o.h / o.w))
  const pic = env.stage(l, o, l.shared ? { orbit: s.cam.orbit, tilt: s.cam.tilt } : { orbit: 0, tilt: 0 }, w, h, s.flat)
  if (pic) { ctx.drawImage(pic.source, -o.w / 2, -o.h / 2, o.w, o.h); return }
  ctx.globalAlpha *= 0.7; missing(ctx, o.w, o.h, '3D scene')
}

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
const plainGrade = (g: Grade | null) => !g || !g.exposure && !g.contrast && !g.saturation && !g.temperature && !g.vignette && !g.grain && (!g.lut || !g.lutAmount)
/** The size a layer has of its own, before it is scaled, turned or placed. */
function sizeOf(ctx: Ctx, env: Env, l: Layer, o: Pose): { w: number; h: number } {
  let { w, h } = o
  ctx.save()
  if (l.type === 'text') { const m = textLayout(ctx, l); w = m.w + l.padding * 2; h = m.h + l.padding * 2; ctx.letterSpacing = '0px' }
  if (l.type === 'captions') { const c = captionAt(ctx, l, o.time); w = c?.w ?? Math.min(l.maxWidth, l.size * 8); h = c?.h ?? l.size * 1.22 }
  if (l.type === 'notification') h = notificationLayout(ctx, l, w, h).h
  if (l.type === 'image' && l.fit === 'contain') { const pic = env.picture(l.assetId); if (pic) { const k = Math.min(w / pic.width, h / pic.height); w = pic.width * k; h = pic.height * k } }
  if (l.type === 'shape' && (l.shape === 'line' || l.shape === 'arrow')) h = l.strokeWidth * (l.shape === 'arrow' ? 6 : 1)
  ctx.restore()
  return { w, h }
}

/** Where a point sits in the picture once depth is taken into account. x and y count from the middle of the frame. */
function through(p: Project, cam: CameraState, x: number, y: number, z: number) {
  const far = p.settings.height / 2 / Math.tan(p.settings.fov * Math.PI / 360), a = -cam.orbit * Math.PI / 180, b = cam.tilt * Math.PI / 180
  // The camera turns around whatever it looks at, which stays in the middle.
  const x1 = x * Math.cos(a) + z * Math.sin(a), z1 = -x * Math.sin(a) + z * Math.cos(a), y1 = y * Math.cos(b) - z1 * Math.sin(b), z2 = y * Math.sin(b) + z1 * Math.cos(b)
  const depth = far / cam.zoom - z2, k = depth > far * 0.02 ? far / depth : 0, r = cam.roll * Math.PI / 180
  return { x: (x1 * Math.cos(r) - y1 * Math.sin(r)) * k, y: (x1 * Math.sin(r) + y1 * Math.cos(r)) * k, k }
}
const STILL = (p: Project): CameraState => ({ x: p.settings.width / 2, y: p.settings.height / 2, zoom: 1, orbit: 0, tilt: 0, roll: 0 })
/** A point of a layer, in its own flat plane, as it lands in the picture. */
function lands(p: Project, l: Layer, o: Pose, cam: CameraState, x: number, y: number) {
  const c = l.space === 'screen' ? STILL(p) : cam, rx = o.rotateX * Math.PI / 180, ry = o.rotateY * Math.PI / 180, rz = o.rotation * Math.PI / 180
  x *= o.scaleX; y *= o.scaleY
  const y1 = y * Math.cos(rx), z1 = y * Math.sin(rx), x2 = x * Math.cos(ry) + z1 * Math.sin(ry), z2 = -x * Math.sin(ry) + z1 * Math.cos(ry)
  const q = through(p, c, o.x + x2 * Math.cos(rz) - y1 * Math.sin(rz) - c.x, o.y + x2 * Math.sin(rz) + y1 * Math.cos(rz) - c.y, o.z + z2)
  return { x: p.settings.width / 2 + q.x, y: p.settings.height / 2 + q.y, k: q.k }
}

/** Fades a canvas out along the soft edge of a layer's crop. */
function soften(s: Ctx, env: Env, l: Layer, o: Pose, place: (c: Ctx) => void, w: number, h: number, scale: number) {
  const c = l.crop!, size = sizeOf(s, env, l, o), m = env.scratch('mask', w, h), f = c.feather
  m.save(); m.filter = `blur(${(f * scale / 2).toFixed(2)}px)`; place(m); m.fillStyle = '#000'
  m.fillRect(-size.w / 2 + size.w * c.left + f / 2, -size.h / 2 + size.h * c.top + f / 2, Math.max(1, size.w * (1 - c.left - c.right) - f), Math.max(1, size.h * (1 - c.top - c.bottom) - f)); m.restore()
  s.save(); s.setTransform(1, 0, 0, 1, 0, 0); s.globalCompositeOperation = 'destination-in'; s.drawImage(m.canvas, 0, 0); s.restore()
}
/** Draws a layer by itself, large enough for the way it will be seen. */
function drawFlat(env: Env, p: Project, l: Layer, o: Pose, slot: string, density: number, margin: number): Flat {
  const s = sizeOf(env.scratch('layer', 8, 8), env, l, o), w = s.w + margin * 2, h = s.h + margin * 2, k = Math.max(0.02, Math.min(density, 4096 / Math.max(w, h)))
  const c = env.scratch(slot, Math.max(2, Math.ceil(w * k)), Math.max(2, Math.ceil(h * k))), mid = (x: Ctx) => { x.setTransform(k, 0, 0, k, w * k / 2, h * k / 2) }
  c.save(); mid(c); drawHere(c, env, p, l, o); c.restore()
  if (l.crop?.feather) soften(c, env, l, o, mid, c.canvas.width, c.canvas.height, k)
  return { canvas: c, w, h }
}
function pixels(env: Env, src: Ctx, w: number, h: number, l: { grade: Grade | null; key?: Layer['key'] }, back: number[] | null, blocks: number, seed: number) {
  const g = plainGrade(l.grade) ? null : l.grade, k = l.key ? rgb(l.key.color) : null
  const done = env.fx(src, { w, h, back, blocks, seed, grade: g, lut: g?.lut ? env.lut(g.lut) : null, key: l.key && k ? { r: k[0], g: k[1], b: k[2], amount: l.key.amount, soft: l.key.soft } : null })
  const out = env.scratch('worked', w, h); out.drawImage(done.source, done.x, done.y, w, h, 0, 0, w, h)
  return out
}
/** Changes what has been drawn so far, inside the layer's own box. */
function drawAdjust(ctx: Ctx, env: Env, l: LayerOf<'adjust'>, o: Pose, place: (c: Ctx) => void, pw: number, ph: number, k: number, seed: number, transparent: boolean) {
  let s = env.scratch('under', pw, ph)
  s.drawImage(ctx.canvas, 0, 0, pw, ph, 0, 0, pw, ph)
  if (l.pixelate * k > 1 || !plainGrade(l.grade)) s = pixels(env, s, pw, ph, l, null, l.pixelate * k, seed)
  if (o.blur * k > 0.3) {
    // A blur is see-through at the edge of the picture. A tiny copy stretched out sits behind it, so nothing sharp shows there.
    const w = Math.max(2, Math.ceil(pw / 24)), h = Math.max(2, Math.ceil(ph / 24)), tiny = env.scratch('tiny', w, h), b = env.scratch('blurred', pw, ph)
    tiny.imageSmoothingQuality = 'high'; tiny.drawImage(s.canvas, 0, 0, w, h); b.drawImage(tiny.canvas, 0, 0, pw, ph)
    b.filter = `blur(${(o.blur * k).toFixed(2)}px)`; b.drawImage(s.canvas, 0, 0); b.filter = 'none'; s = b
  }
  const m = env.scratch('mask', pw, ph), f = l.feather
  m.save(); if (f) m.filter = `blur(${(f * k / 2).toFixed(2)}px)`
  place(m); put(m, o); const w = Math.max(1, o.w - f), h = Math.max(1, o.h - f)
  if (l.shape === 'ellipse') { m.beginPath(); m.ellipse(0, 0, w / 2, h / 2, 0, 0, 7) } else box(m, -w / 2, -h / 2, w, h, l.radius)
  m.fillStyle = '#000'; m.fill(); m.restore()
  s.save(); s.setTransform(1, 0, 0, 1, 0, 0); s.globalCompositeOperation = 'destination-in'; s.drawImage(m.canvas, 0, 0); s.restore()
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = o.opacity
  if (transparent && l.blend === 'normal') { ctx.globalCompositeOperation = 'destination-out'; ctx.drawImage(m.canvas, 0, 0); ctx.globalCompositeOperation = 'lighter' } else ctx.globalCompositeOperation = BLEND[l.blend]
  ctx.drawImage(s.canvas, 0, 0); ctx.restore()
}

/** The 2D layers shown inside 3D scenes, which leave the flat picture. */
const heldBy = new WeakMap<Project, Set<string>>()
export function held(p: Project) {
  let s = heldBy.get(p)
  if (!s) heldBy.set(p, s = new Set(p.layers.flatMap(l => l.type === 'stage' && !l.hidden ? l.items.flatMap(i => i.kind === 'layer' && i.layer !== l.id ? [i.layer] : []) : [])))
  return s
}

/** Draws one complete frame. The result depends only on the project and the time. */
export function renderAt(ctx: Ctx, env: Env, raw: Project, t: number, scale = 1, transparent = false) {
  const p = resolve(raw), { width: W, height: H, seed } = p.settings, cam = cameraAt(p, t), pw = Math.round(W * scale), ph = Math.round(H * scale), inside = held(p)
  const screen = (c: Ctx) => c.setTransform(scale, 0, 0, scale, 0, 0)
  const world = (c: Ctx) => { screen(c); c.translate(W / 2, H / 2); if (cam.roll) c.rotate(cam.roll * Math.PI / 180); c.scale(cam.zoom, cam.zoom); c.translate(-cam.x, -cam.y) }
  scene = { cam, scale, flat: id => { const l = p.layers.find(x => x.id === id); return l && l.type !== 'stage' && l.type !== 'cursor' && l.type !== 'adjust' && isLive(p, l, t) ? drawFlat(env, p, l, { ...poseAt(p, l, t), skew: 0 }, `flat-${id}`, 1.5, 0) : null } }
  ctx.save(); screen(ctx); ctx.globalAlpha = 1
  if (transparent) ctx.clearRect(0, 0, W, H); else drawBackground(ctx, env, p, cam)
  if (p.settings.desktop.bar) { ctx.save(); world(ctx); drawBar(ctx, p); ctx.restore() }
  for (const l of p.layers) {
    if (!isLive(p, l, t) || inside.has(l.id)) continue
    const o = poseAt(p, l, t), space = l.space === 'screen', place = space ? screen : world, k = scale * (space ? 1 : cam.zoom)
    if (o.opacity <= 0.001) continue
    if (l.type === 'adjust') { drawAdjust(ctx, env, l, o, place, pw, ph, k, seed ^ Math.floor(t * p.settings.fps), transparent); continue }
    const deep = l.is3D && l.type !== 'cursor' && (o.z !== 0 || o.rotateX !== 0 || o.rotateY !== 0 || !space && (cam.orbit !== 0 || cam.tilt !== 0)), work = !plainGrade(l.grade) || !!l.key, blur = o.blur * k, filters = filtersAt(p, l, t)
    if (o.opacity >= 0.999 && !o.glitch && !o.flash && !deep && !work && blur < 0.3 && l.blend === 'normal' && !l.crop?.feather && !filters.length) { ctx.save(); place(ctx); drawLayer(ctx, env, p, l, o); ctx.restore(); continue }
    // Everything else treats the layer as one flat picture, so overlapping parts don't show through a fade.
    let s: Ctx
    const noisy = seed ^ hash(l.id) ^ Math.floor(t * p.settings.fps)
    if (deep) {
      const margin = 90 / Math.max(0.05, o.scaleX), near = lands(p, l, o, cam, 0, 0).k, flat = drawFlat(env, p, l, o, 'flat', o.scaleX * Math.max(0.05, near) * scale * 1.25, margin), at = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => lands(p, l, o, cam, x * flat.w / 2, y * flat.h / 2))
      // Part of it is behind the camera.
      if (at.some(q => !q.k)) continue
      s = pixels(env, flat.canvas, pw, ph, l, backTo(at.map(q => [q.x * scale, q.y * scale]), flat.canvas.canvas.width, flat.canvas.canvas.height), 0, noisy)
    } else {
      s = env.scratch('layer', pw, ph); s.save(); place(s); drawLayer(s, env, p, l, o); s.restore()
      if (l.crop?.feather) soften(s, env, l, o, c => { place(c); put(c, o) }, pw, ph, k * o.scaleX)
      if (work) s = pixels(env, s, pw, ph, l, null, 0, noisy)
    }
    for (const { f, i, progress } of filters) {
      const pic = env.plugin({ ...jobFor(p, l), slot: `${l.id}#${i}`, use: f.use, props: f.props, w: W, h: H, pw, ph, time: o.time, duration: f.when === 'always' ? l.duration : f.duration, progress, box: boundsAt(env.scratch('measure', 8, 8), env, p, l, t) }, s)
      // Without its plugin, a layer looks the way it does without the effect.
      if (typeof pic === 'object') { s = env.scratch('filtered', pw, ph); s.drawImage(pic.source, 0, 0, pw, ph) }
    }
    if (o.flash) { s.save(); s.setTransform(1, 0, 0, 1, 0, 0); s.globalCompositeOperation = 'source-atop'; s.fillStyle = `rgba(255,255,255,${o.flash})`; s.fillRect(0, 0, pw, ph); s.restore() }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = o.opacity; ctx.globalCompositeOperation = BLEND[l.blend]
    if (blur >= 0.3) ctx.filter = `blur(${blur.toFixed(2)}px)`
    if (o.glitch) {
      const tick = Math.floor(t * 18), bands = 14, salt = seed ^ hash(l.id)
      for (let i = 0; i < bands; i++) {
        const y0 = Math.floor(ph * i / bands), bh = Math.floor(ph * (i + 1) / bands) - y0
        const n = noise(salt + i, tick), dx = Math.abs(n) > 0.45 ? n * 90 * scale * o.glitch : 0
        ctx.drawImage(s.canvas, 0, y0, pw, bh, dx, y0, pw, bh)
        if (dx) { ctx.save(); ctx.globalAlpha *= 0.45; ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(s.canvas, 0, y0, pw, bh, -dx * 0.6, y0, pw, bh); ctx.restore() }
      }
    } else ctx.drawImage(s.canvas, 0, 0)
    ctx.restore()
  }
  if (!plainGrade(p.settings.look)) {
    const s = env.scratch('under', pw, ph); s.drawImage(ctx.canvas, 0, 0, pw, ph, 0, 0, pw, ph)
    const done = pixels(env, s, pw, ph, { grade: p.settings.look }, null, 0, seed ^ Math.floor(t * p.settings.fps))
    ctx.setTransform(1, 0, 0, 1, 0, 0); if (transparent) ctx.clearRect(0, 0, pw, ph); ctx.drawImage(done.canvas, 0, 0)
  }
  ctx.restore(); scene = null
}

export type Bounds = { x: number; y: number; w: number; h: number; rotation: number }
/** Where a layer appears in the finished frame, before rotation. x/y is its centre. */
export function boundsAt(ctx: Ctx, env: Env, raw: Project, plainLayer: Layer, t: number): Bounds {
  const p = resolve(raw), l = p === raw ? plainLayer : p.layers.find(x => x.id === plainLayer.id) ?? plainLayer, o = poseAt(p, l, t)
  let { x, y } = o, { w, h } = sizeOf(ctx, env, l, o)
  if (l.type === 'cursor') { const c = cursorAt(p, l, o); w = l.size * 0.62 * c.size; h = l.size * 0.92 * c.size; x = c.x + w / 2 * o.scaleX; y = c.y + h / 2 * o.scaleY }
  if (l.is3D && l.type !== 'cursor') { const q = lands(p, l, o, cameraAt(p, t), 0, 0); if (q.k) return { x: q.x, y: q.y, w: w * o.scaleX * q.k, h: h * o.scaleY * q.k, rotation: o.rotation } }
  w *= o.scaleX; h *= o.scaleY
  if (l.space === 'screen') return { x, y, w, h, rotation: o.rotation }
  const cam = cameraAt(p, t), { width: W, height: H } = p.settings, r = cam.roll * Math.PI / 180, dx = (x - cam.x) * cam.zoom, dy = (y - cam.y) * cam.zoom
  return { x: W / 2 + dx * Math.cos(r) - dy * Math.sin(r), y: H / 2 + dx * Math.sin(r) + dy * Math.cos(r), w: w * cam.zoom, h: h * cam.zoom, rotation: o.rotation + cam.roll }
}
