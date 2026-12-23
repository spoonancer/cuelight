/**
 * Characters made of simple parts on a skeleton. Everything follows from the time alone: a pose is a set of angles,
 * poses flow into each other, and hands can be told to reach a place while the elbow works itself out.
 */
import type { Cast, Layer, LayerOf, Mouth, Project, Slot, Wear } from './schema.ts'
import { clamp, easing, hash, lerp, noise, poseAt, type Pose } from './motion.ts'
import type { Env } from './render.ts'
import { silent } from './tracks.ts'
import { itemFor } from './wardrobe.ts'

type Ctx = CanvasRenderingContext2D
type P = { x: number; y: number }
type Name = NonNullable<LayerOf<'character'>['poses'][number]['pose']>
type Face = NonNullable<LayerOf<'character'>['poses'][number]['face']>

/** Degrees. An arm or leg at 0 hangs straight down and opens outward, and its lower half counts from the upper. */
type Body = { drop: number; lean: number; head: number; lift: number; aL: number; bL: number; aR: number; bR: number; tL: number; sL: number; tR: number; sR: number }
const STAND: Body = { drop: 0, lean: 0, head: 0, lift: 0, aL: 12, bL: 6, aR: 12, bR: 6, tL: 4, sL: 0, tR: 4, sR: 0 }
function bodyOf(name: Name, t: number): Body {
  const w = (hz: number, by = 0) => Math.sin(t * hz * Math.PI * 2 + by)
  const of = (b: Partial<Body>): Body => ({ ...STAND, ...b })
  switch (name) {
    case 'stand': return STAND
    case 'wave': return of({ aR: 128, bR: 26 + 22 * w(1.7), head: 4, lean: -2 })
    case 'think': return of({ aR: 26, bR: -190, aL: 30, bL: -112, head: -6 })
    case 'shocked': return of({ aL: 62, bL: 96, aR: 62, bR: 96, lift: 10, head: -3, drop: -6 })
    case 'shrug': return of({ aL: 34, bL: 82, aR: 34, bR: 82, lift: 14, head: 7 })
    case 'typing': return of({ aL: 18, bL: -82 + 5 * w(3.1), aR: 18, bR: -82 + 5 * w(3.7, 1), head: 3 + w(0.3), lean: 2 })
    case 'point_right': return of({ aR: 92, bR: 0, lean: 3, head: 4 })
    case 'point_left': return of({ aL: 92, bL: 0, lean: -3, head: -4 })
    case 'arms_crossed': return of({ aL: 24, bL: -116, aR: 24, bR: -108, head: -3 })
    case 'cheer': return of({ aL: 150 + 7 * w(2.2), bL: 12, aR: 150 + 7 * w(2.2, 0.6), bR: 12, drop: -10 * Math.abs(w(1.6)), head: 3 * w(1.6) })
    case 'hands_on_hips': return of({ aL: 50, bL: -98, aR: 50, bR: -98, tL: 9, tR: 9 })
    case 'facepalm': return of({ aR: 38, bR: -198, head: 13, lean: 3 })
    case 'sit': return of({ drop: 92, tL: 62, sL: -58, tR: 62, sR: -58, aL: 20, bL: -34, aR: 20, bR: -34 })
    case 'walk': return of({ tL: 22 * w(0.95), sL: -12 - 10 * w(0.95, 1), tR: 22 * w(0.95), sR: -12 - 10 * w(0.95, 1), aL: 8 - 20 * w(0.95), bL: 16, aR: 8 - 20 * w(0.95), bR: 16, drop: -7 * Math.abs(w(0.95)), lean: 2 * w(0.95) })
    case 'run': return of({ tL: 38 * w(1.7), sL: -28 - 20 * w(1.7, 1), tR: 38 * w(1.7), sR: -28 - 20 * w(1.7, 1), aL: 10 - 38 * w(1.7), bL: 74, aR: 10 - 38 * w(1.7), bR: 74, drop: -16 * Math.abs(w(1.7)), lean: 6 })
  }
}
/** Open eyes, how the brows slant and sit, how far the mouth turns up, and how much it hangs open. */
type Look = { lid: number; slant: number; brow: number; apart: number; smile: number; open: number; pupil: number }
const FACE: Record<Face, Look> = {
  neutral: { lid: 1, slant: 0, brow: 0, apart: 0, smile: 0.35, open: 0, pupil: 1 }, happy: { lid: 0.92, slant: -4, brow: -6, apart: 0, smile: 1, open: 0.45, pupil: 1.1 },
  angry: { lid: 0.72, slant: 20, brow: 9, apart: 0, smile: -0.7, open: 0, pupil: 0.85 }, skeptical: { lid: 0.7, slant: 6, brow: -2, apart: 13, smile: -0.2, open: 0, pupil: 0.95 },
  wide: { lid: 1.28, slant: -6, brow: -16, apart: 0, smile: 0, open: 0.8, pupil: 0.72 }, sad: { lid: 0.78, slant: -18, brow: 0, apart: 0, smile: -0.9, open: 0, pupil: 1.1 },
  sleepy: { lid: 0.36, slant: -4, brow: 3, apart: 0, smile: 0.1, open: 0.12, pupil: 1 },
}
const mix = <T extends Record<string, number>>(a: T, b: T, q: number) => q >= 1 ? b : Object.fromEntries(Object.keys(a).map(k => [k, lerp(a[k], b[k], q)])) as T

type Reach = P & { on: number }
type Figure = { body: Body; face: Look; look: Reach; hands: string; L: Reach; R: Reach }
/** Everything the poses say at a moment. Each flows from wherever the last had got to. */
function figureAt(l: LayerOf<'character'>, t: number): Figure {
  const f: Figure = { body: STAND, face: FACE.neutral, look: { x: 0, y: 0, on: 0 }, hands: l.cast.hands, L: { x: 0, y: 0, on: 0 }, R: { x: 0, y: 0, on: 0 } }
  const reach = (was: Reach, to: P | null, q: number): Reach => to ? { x: was.on > 0.001 ? lerp(was.x, to.x, q) : to.x, y: was.on > 0.001 ? lerp(was.y, to.y, q) : to.y, on: lerp(was.on, 1, q) } : { ...was, on: lerp(was.on, 0, q) }
  for (const s of [...l.poses].sort((a, b) => a.at - b.at)) {
    if (s.at > t) break
    const q = s.duration ? easing(s.ease, (t - s.at) / s.duration) : 1, calm = clamp(q)
    if (s.pose) f.body = mix(f.body, bodyOf(s.pose, t), q)
    if (s.face) f.face = mix(f.face, FACE[s.face], calm)
    if (s.look !== undefined) f.look = reach(f.look, s.look, calm)
    if (s.handL !== undefined) f.L = reach(f.L, s.handL, q)
    if (s.handR !== undefined) f.R = reach(f.R, s.handR, q)
    if (s.hands) f.hands = s.hands
    else if (s.pose) f.hands = s.pose === 'point_left' || s.pose === 'point_right' ? 'point' : s.pose === 'cheer' || s.pose === 'hands_on_hips' ? 'fist' : l.cast.hands
  }
  return f
}

const rad = Math.PI / 180
export function measures(c: Cast) {
  const bean = c.rig === 'bean', chest = (bean ? 150 : 168) * c.body, head = 95 * c.head, thigh = (bean ? 34 : 96) * c.legs, shin = (bean ? 26 : 92) * c.legs
  return { bean, chest, head, thigh, shin, arm: (bean ? 64 : 82) * c.arms, fore: (bean ? 58 : 78) * c.arms, wide: 62 * c.width, legs: thigh + shin, tall: chest + head * 2 + thigh + shin + 20 }
}
export function characterBox(l: Layer) {
  if (l.type !== 'character') return { w: 0, h: 0 }
  const m = measures(l.cast)
  return { w: Math.max(m.head * 2 + 40, m.wide * 2 + m.arm * 1.5), h: m.tall }
}
/** The bones at a moment, around the layer's own center. */
function bones(l: LayerOf<'character'>, f: Figure, t: number, seed: number, to: (q: P) => P) {
  const m = measures(l.cast), b = f.body, breath = l.idle ? Math.sin((t + (seed & 7)) * 1.9) : 0
  const ground = m.tall / 2, hip = { x: 0, y: ground - m.legs + b.drop * l.cast.legs }, lean = (b.lean + breath * 0.4) * rad
  const up = m.chest + breath * 2.4, neck = { x: hip.x + Math.sin(lean) * up, y: hip.y - Math.cos(lean) * up }, tilt = lean + (b.head + breath * 0.7) * rad
  const head = { x: neck.x + Math.sin(tilt) * m.head * 0.92, y: neck.y - Math.cos(tilt) * m.head * 0.92 }
  const arm = (side: 1 | -1, a: number, e: number, r: Reach) => {
    const s = { x: neck.x + side * (m.wide - 6) * Math.cos(lean) - Math.sin(lean) * -26, y: neck.y + 26 - b.lift - breath * 1.5 + side * (m.wide - 6) * Math.sin(lean) }
    const dir = (deg: number) => ({ x: Math.sin(deg * rad) * side, y: Math.cos(deg * rad) }), u = dir(a), v = dir(a + e)
    let el = { x: s.x + u.x * m.arm, y: s.y + u.y * m.arm }, h = { x: el.x + v.x * m.fore, y: el.y + v.y * m.fore }
    if (r.on > 0.001) {
      const goal = to(r); h = { x: lerp(h.x, goal.x, r.on), y: lerp(h.y, goal.y, r.on) }
      const dx = h.x - s.x, dy = h.y - s.y, far = Math.hypot(dx, dy) || 1, d = clamp(far, Math.abs(m.arm - m.fore) + 1, m.arm + m.fore - 0.5)
      if (far !== d) h = { x: s.x + dx / far * d, y: s.y + dy / far * d }
      const bend = Math.acos(clamp((m.arm ** 2 + d ** 2 - m.fore ** 2) / (2 * m.arm * d), -1, 1)), line = Math.atan2(dy, dx)
      // Of the two ways an elbow could go, people's hang down and away from the body.
      const ways = [line + bend, line - bend].map(w => ({ x: s.x + Math.cos(w) * m.arm, y: s.y + Math.sin(w) * m.arm })), best = (q: P) => q.y + side * q.x * 0.6
      el = best(ways[0]) > best(ways[1]) ? ways[0] : ways[1]
    }
    return { s, el, h, turn: Math.atan2(h.y - el.y, h.x - el.x) }
  }
  const leg = (side: 1 | -1, a: number, e: number) => {
    const s = { x: hip.x + side * m.wide * 0.46, y: hip.y - 6 }, k = { x: s.x + Math.sin(a * rad) * side * m.thigh, y: s.y + Math.cos(a * rad) * m.thigh }
    return { s, k, f: { x: k.x + Math.sin((a + e) * rad) * side * m.shin, y: k.y + Math.cos((a + e) * rad) * m.shin } }
  }
  return { m, hip, neck, head, lean, tilt, L: arm(-1, b.aL, b.bL, f.L), R: arm(1, b.aR, b.bR, f.R), legL: leg(-1, b.tL, b.sL), legR: leg(1, b.tR, b.sR) }
}

const paths = new Map<string, Path2D>()
function path(d: string) { let p = paths.get(d); if (!p) paths.set(d, p = new Path2D(d)); return p }

/** The mouth for a sound clip at a moment of the video, when it is one this character speaks. */
export function mouthAt(p: Project, l: LayerOf<'character'>, t: number): Mouth | null {
  const v = l.voice, own = v && p.audio.find(a => a.id === v.clip)
  // A recording that has been cut goes on in its other pieces.
  const c = own && (t >= own.start && t < own.start + own.duration ? own : p.audio.find(a => a.assetId === own.assetId && t >= a.start && t < a.start + a.duration))
  if (!v || !c || t < c.start || t >= c.start + c.duration || silent(p, c) || !v.cues.length) return null
  const at = t - c.start + c.offset
  let lo = 0, hi = v.cues.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (v.cues[mid][0] <= at) lo = mid + 1; else hi = mid }
  return v.cues[lo - 1]?.[1] ?? 'closed'
}

export function drawCharacter(ctx: Ctx, env: Env, p: Project, l: LayerOf<'character'>, o: Pose) {
  const c = l.cast, t = o.time, seed = p.settings.seed ^ hash(l.id), side = l.flip ? -1 : 1, clock = t + l.start - l.trim
  // Places on the stage are turned into the character's own space.
  const local = (x: number, y: number, q: Pose) => { const a = -q.rotation * rad, dx = x - q.x, dy = y - q.y; return { x: (dx * Math.cos(a) - dy * Math.sin(a)) / (q.scaleX || 1) * side, y: (dx * Math.sin(a) + dy * Math.cos(a)) / (q.scaleY || 1) } }
  // A hand that is told to reach somewhere on the left still is the left one after the character turns around.
  const at = (time: number, q: Pose) => { const f = figureAt(l, time), g = side < 0 ? { ...f, L: f.R, R: f.L } : f; return { f: g, b: bones(l, g, time, seed, r => local(r.x, r.y, q)) } }
  const { f, b } = at(t, o), m = b.m

  /** How far loose things trail behind: the head's own movement a moment ago, dying away with a swing. */
  let swing = 0
  if (Object.values(c.wear).some(w => w && w.item)) for (let i = 1; i <= 6; i++) {
    const before = t - i * 0.05, q = poseAt(p, l, clock - i * 0.05), was = at(Math.max(0, before), q).b
    swing += ((b.head.x - was.head.x) + (o.x - q.x) / (o.scaleX || 1) * side + (b.tilt - was.tilt) * 60) * Math.exp(-i * 0.55) * Math.cos(i * 0.9) * 0.9
  }
  swing = clamp(swing, -40, 40)

  ctx.scale(side, 1)
  ctx.lineJoin = ctx.lineCap = 'round'
  const line = (w = c.line) => { if (w > 0) { ctx.strokeStyle = c.outline; ctx.lineWidth = w; ctx.stroke() } }
  const wear = (slot: Slot, where: P, turn: number, size: number, back: boolean) => {
    const w = c.wear[slot]
    if (!w || !w.item && !w.assetId) return
    const item = w.item ? itemFor(slot, w.item) : undefined, loose = item?.loose ?? 0
    ctx.save(); ctx.translate(where.x, where.y); ctx.rotate(turn - swing * loose * 0.012); ctx.scale(size, size); ctx.translate(w.x, w.y); ctx.rotate(w.rotation * rad); ctx.scale(w.scale, w.scale)
    if (item) for (const s of item.shapes) {
      if (!!s.back !== back) continue
      const d = path(s.d), ink = (k: string) => k === '1' ? w.color : k === '2' ? w.color2 : k === '-' ? c.outline : k
      if (s.stroke) {
        if (s.line !== false && c.line > 0) { ctx.strokeStyle = c.outline; ctx.lineWidth = (s.width ?? 6) + c.line; ctx.stroke(d) }
        ctx.strokeStyle = ink(s.stroke); ctx.lineWidth = s.width ?? 6; ctx.stroke(d)
      }
      if (s.fill) { ctx.fillStyle = ink(s.fill); ctx.fill(d); if (s.line !== false && c.line > 0) { ctx.strokeStyle = c.outline; ctx.lineWidth = c.line * 0.8; ctx.stroke(d) } }
    } else if (!back) picture(w)
    ctx.restore()
  }
  const picture = (w: Wear) => { const pic = env.picture(w.assetId); if (pic) { const k = 190 / Math.max(pic.width, pic.height); ctx.drawImage(pic.source, -pic.width * k / 2, -pic.height * k / 2, pic.width * k, pic.height * k) } }

  const chest = b.neck, tall = m.chest / 168
  wear('back', chest, b.lean, tall, true); wear('hair', b.head, b.tilt, m.head / 95, true); wear('head_top', b.head, b.tilt, m.head / 95, true)

  /** A limb is a thick line with a thicker one behind it for the outline. */
  const limb = (pts: P[], w: number, color: string) => {
    ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); for (const q of pts.slice(1)) ctx.lineTo(q.x, q.y)
    if (c.line > 0) { ctx.strokeStyle = c.outline; ctx.lineWidth = w + c.line * 2; ctx.stroke() }
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke()
  }
  for (const g of [b.legL, b.legR]) {
    const s = g === b.legL ? -1 : 1
    if (!m.bean) limb([g.s, g.k, g.f], 38 * c.width, c.bottom)
    ctx.beginPath(); ctx.ellipse(g.f.x + s * 9, g.f.y - 4, 36, 18, 0, 0, 7); ctx.fillStyle = c.shoes; ctx.fill(); line()
  }
  const arm = (g: typeof b.L) => { if (!m.bean) limb([g.s, g.el, g.h], 32 * c.width, c.top) }
  const hand = (g: typeof b.L, slot: 'hand_L' | 'hand_R') => {
    const s = g === b.L ? -1 : 1, r = m.bean ? 27 : 21, holds = c.wear[slot], shape = holds?.item || holds?.assetId ? 'hold' : f.hands
    ctx.save(); ctx.translate(g.h.x, g.h.y); ctx.rotate(g.turn - Math.PI / 2)
    if (shape === 'point') { ctx.beginPath(); ctx.roundRect(-7, r * 0.3, 15, r * 1.75, 8); ctx.fillStyle = c.skin; ctx.fill(); line(c.line * 0.8) }
    if (shape === 'open') for (const [x, y, a] of [[-r * 0.62, r * 0.75, 0.35], [0, r * 1, 0], [r * 0.62, r * 0.75, -0.35]]) { ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.beginPath(); ctx.roundRect(-7, -r * 0.5, 14, r * 1.05, 7); ctx.fillStyle = c.skin; ctx.fill(); line(c.line * 0.8); ctx.restore() }
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fillStyle = c.skin; ctx.fill()
    if (shape === 'open' || shape === 'point') { ctx.save(); ctx.beginPath(); ctx.arc(0, 0, r, Math.PI * 0.82, Math.PI * 2.18); line(c.line * 0.9); ctx.restore() } else line(c.line * 0.9)
    ctx.beginPath(); ctx.ellipse(-s * r * 0.85, -r * 0.05, r * 0.34, r * 0.6, s * 0.5, 0, 7); ctx.fillStyle = c.skin; ctx.fill(); line(c.line * 0.7)
    ctx.restore()
  }
  // Folded or raised arms pass in front of the chest, hanging ones behind it.
  const front = (g: typeof b.L, s: 1 | -1) => (g.h.x - b.neck.x) * s < m.wide * 0.75 || g.h.y < b.neck.y + 20
  const before: [typeof b.L, 'hand_L' | 'hand_R'][] = []
  for (const [g, slot, s] of [[b.L, 'hand_L', -1], [b.R, 'hand_R', 1]] as const) if (front(g, s)) before.push([g, slot]); else { arm(g); wear(slot, g.h, 0, 1, false); hand(g, slot) }

  // The body, in its own space with the shoulders at the top.
  ctx.save(); ctx.translate(chest.x, chest.y); ctx.rotate(b.lean)
  ctx.beginPath()
  const w = m.wide, h = m.chest
  if (m.bean) ctx.ellipse(0, h * 0.52, w * 1.32, h * 0.62, 0, 0, 7)
  else { ctx.moveTo(-w, 26); ctx.quadraticCurveTo(-w, -6, -w * 0.5, -10); ctx.lineTo(w * 0.5, -10); ctx.quadraticCurveTo(w, -6, w, 26); ctx.lineTo(w * 0.94, h); ctx.quadraticCurveTo(0, h + 20, -w * 0.94, h); ctx.closePath() }
  ctx.fillStyle = c.top; ctx.fill()
  if (!m.bean) { ctx.save(); ctx.clip(); ctx.fillStyle = c.bottom; ctx.fillRect(-w * 1.2, h - 12, w * 2.4, 60); ctx.restore() }
  ctx.save(); ctx.clip(); ctx.scale(w / 62, h / 168); wear('torso_front', { x: 0, y: 0 }, 0, 1, false); ctx.restore()
  ctx.beginPath()
  if (m.bean) ctx.ellipse(0, h * 0.52, w * 1.32, h * 0.62, 0, 0, 7)
  else { ctx.moveTo(-w, 26); ctx.quadraticCurveTo(-w, -6, -w * 0.5, -10); ctx.lineTo(w * 0.5, -10); ctx.quadraticCurveTo(w, -6, w, 26); ctx.lineTo(w * 0.94, h); ctx.quadraticCurveTo(0, h + 20, -w * 0.94, h); ctx.closePath() }
  line(); ctx.restore()
  wear('back', chest, b.lean, tall, false); wear('neck', chest, b.lean, tall, false)

  // The head.
  const r = m.head
  ctx.save(); ctx.translate(b.head.x, b.head.y); ctx.rotate(b.tilt); ctx.scale(r / 95, r / 95)
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(s * 95, 6, 15, 21, 0, 0, 7); ctx.fillStyle = c.skin; ctx.fill(); line(c.line * 0.9) }
  ctx.beginPath(); ctx.ellipse(0, 0, 95, 95, 0, 0, 7); ctx.fillStyle = c.skin; ctx.fill(); line()
  const F = f.face, aim = f.look.on > 0.001 ? local(f.look.x, f.look.y, o) : null, far = aim ? Math.hypot(aim.x - b.head.x, aim.y - b.head.y) || 1 : 1
  const gaze = aim ? { x: (aim.x - b.head.x) / far * 9 * f.look.on, y: (aim.y - b.head.y) / far * 8 * f.look.on } : { x: l.idle ? 2 * Math.sin(t * 0.7 + seed % 5) : 0, y: 0 }
  // Blinks come every few seconds, never quite evenly.
  const beat = Math.floor(t / 3.1), when = beat * 3.1 + 1.4 + noise(seed, beat) * 1.1, q = Math.abs(t - when) / 0.09, lid = Math.max(0.04, F.lid * (l.blink && q < 1 ? q : 1))
  for (const s of [-1, 1]) {
    const x = s * 36, y = -8
    if (c.eyes === 'round') {
      ctx.save(); ctx.beginPath(); ctx.ellipse(x, y, 21, 25 * lid, 0, 0, 7); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.save(); ctx.clip()
      ctx.beginPath(); ctx.arc(x + gaze.x, y + gaze.y, 11.5 * F.pupil, 0, 7); ctx.fillStyle = '#171a26'; ctx.fill(); ctx.beginPath(); ctx.arc(x + gaze.x + 4, y + gaze.y - 4, 3.6, 0, 7); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.restore(); line(c.line * 0.65); ctx.restore()
    } else { ctx.beginPath(); ctx.ellipse(x + gaze.x, y + gaze.y, 9 * F.pupil, 13 * lid, 0, 0, 7); ctx.fillStyle = c.outline; ctx.fill() }
    ctx.save(); ctx.translate(x, -46 + F.brow - (s > 0 ? F.apart : 0)); ctx.rotate(s * -F.slant * rad * -1 * 1); ctx.beginPath(); ctx.moveTo(-17, 0); ctx.quadraticCurveTo(0, -7, 17, 0); ctx.strokeStyle = c.outline; ctx.lineWidth = 8; ctx.stroke(); ctx.restore()
  }
  const said = mouthAt(p, l, clock), my = 40
  ctx.beginPath(); ctx.fillStyle = '#6b2130'
  const hole = (w: number, h: number) => { ctx.ellipse(0, my, w, h, 0, 0, 7); ctx.fill(); ctx.save(); ctx.clip(); ctx.fillStyle = '#e8737f'; ctx.beginPath(); ctx.ellipse(0, my + h * 0.95, w * 0.8, h * 0.6, 0, 0, 7); ctx.fill(); ctx.restore(); ctx.beginPath(); ctx.ellipse(0, my, w, h, 0, 0, 7); line(c.line * 0.7) }
  if (said === 'A') hole(24, 19)
  else if (said === 'E') hole(29, 10)
  else if (said === 'O') hole(14, 17)
  else if (said === 'M') { ctx.moveTo(-15, my); ctx.lineTo(15, my); line(6.5) }
  else if (!said && F.open > 0.05) {
    // A smile with the mouth open.
    const w = 27, up = F.smile * 7, deep = 6 + 24 * F.open
    ctx.moveTo(-w, my - up); ctx.quadraticCurveTo(0, my + (F.smile > 0.2 ? 2 : -deep * 0.8), w, my - up); ctx.quadraticCurveTo(w * 0.7, my + deep, 0, my + deep); ctx.quadraticCurveTo(-w * 0.7, my + deep, -w, my - up); ctx.closePath(); ctx.fill(); line(c.line * 0.7)
  } else { ctx.moveTo(-22, my - F.smile * 6); ctx.quadraticCurveTo(0, my + F.smile * 14, 22, my - F.smile * 6); line(6.5) }
  ctx.restore()
  for (const slot of ['face_mouth', 'face_eyes', 'hair', 'head_top'] as const) wear(slot, b.head, b.tilt, r / 95, false)
  for (const [g, slot] of before) { arm(g); wear(slot, g.h, 0, 1, false); hand(g, slot) }
}
