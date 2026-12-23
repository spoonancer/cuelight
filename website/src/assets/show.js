// Plays a "show": windows, a mouse and a camera drawn on a canvas, from a list of steps.
// The opening show is written by hand below. The other one is whatever the visitor did on the desktop.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), lerp = (a, b, p) => a + (b - a) * p
const ease = p => p < .5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2
const mix = (a, b, p) => ({ ...b, x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), w: lerp(a.w, b.w, p), h: lerp(a.h, b.h, p) })
export const NAMES = { cuelight: 'Cuelight', files: 'Files', browser: 'Browser', guides: 'Guides', settings: 'Settings', note: 'Note', terminal: 'Terminal', title: 'Title' }

/** Steps have { kind, app, before, after, at, path, hold }. This gives each its place in time. */
export function compile({ w, h, steps }) {
  let t = 0, mouse = { x: w * .55, y: h * .92 }, view = { x: w / 2, y: h / 2, z: 1 }
  const list = steps.map(s => {
    const travel = s.at ? clamp(Math.hypot(s.at.x - mouse.x, s.at.y - mouse.y) * 1.1, 260, 800) : 0
    const act = s.path ? clamp(s.path.at(-1)[0], 450, 3500) : 420, hold = s.hold ?? 280, from = mouse
    if (s.path) { const e = s.path.at(-1); mouse = { x: e[5], y: e[6] } } else if (s.at) mouse = { ...s.at }
    const box = s.wide ? null : [s.after, s.before].map(l => l.find(a => a.app === s.app)).find(Boolean)
    const next = box ? { x: box.x + box.w / 2, y: box.y + box.h / 2, z: clamp(Math.min(w * .74 / box.w, h * .74 / box.h), 1, 1.9) } : { x: w / 2, y: h / 2, z: 1 }
    const out = { ...s, t, travel, act, end: t + travel + act + hold, from, view0: view, view1: next }
    view = next; t = out.end; return out
  })
  const born = new Map(), spans = []
  for (const s of list) for (const app of new Set([...s.before, ...s.after].map(a => a.app))) {
    const was = s.before.some(a => a.app === app), is = s.after.some(a => a.app === app), when = s.t + s.travel
    if (!born.has(app)) born.set(app, was ? s.t : when)
    if (was && !is) { spans.push([app, born.get(app), when + s.act]); born.delete(app) }
  }
  for (const [app, from] of born) spans.push([app, from, t])
  const tracks = [{ name: 'Camera', kind: 'camera', spans: [] }, { name: 'Mouse', kind: 'mouse', spans: t ? [[0, t]] : [] }]
  for (const s of list) if (s.view1.z > 1.05) { const last = tracks[0].spans.at(-1); if (last && last[1] === s.t) last[1] = s.end; else tracks[0].spans.push([s.t, s.end]) }
  for (const [app, a, b] of spans.sort((p, q) => p[1] - q[1])) { let row = tracks.find(r => r.kind === app); if (!row) tracks.push(row = { name: NAMES[app], kind: app, spans: [] }); row.spans.push([a, b]) }
  return { w, h, list, spans, tracks, length: t }
}

function along(path, p) {
  const ms = p * path.at(-1)[0]; let i = 1; while (i < path.length - 1 && path[i][0] < ms) i++
  const a = path[i - 1], b = path[i], q = clamp((ms - a[0]) / (b[0] - a[0] || 1), 0, 1)
  return a.map((v, k) => lerp(v, b[k], q))
}
/** What the picture looks like at one moment. */
export function at(show, time) {
  const s = show.list.find(s => time < s.end) ?? show.list.at(-1)
  if (!s) return { wins: [], mouse: { x: show.w * .55, y: show.h * .6 }, view: { x: show.w / 2, y: show.h / 2, z: 1 } }
  const u = time - s.t, p = clamp((u - s.travel) / s.act, 0, 1), e = ease(p), wins = []
  const m = s.travel ? ease(clamp(u / s.travel, 0, 1)) : 1; let mouse = { x: lerp(s.from.x, s.at?.x ?? s.from.x, m), y: lerp(s.from.y, s.at?.y ?? s.from.y, m) }, now
  if (s.path && p > 0) { now = along(s.path, p); mouse = { x: now[5], y: now[6], down: p < 1 } }
  else if (s.at) mouse.down = p > 0 && p < .35
  for (const a of p > 0 ? [...s.before.filter(a => !s.after.some(b => b.app === a.app)), ...s.after] : s.before) {
    const was = s.before.find(b => b.app === a.app), is = s.after.find(b => b.app === a.app)
    const win = was && is ? (now && a.app === s.app ? { ...is, x: now[1], y: now[2], w: now[3], h: now[4] } : mix(was, is, e)) : { ...a, alpha: p > 0 ? (is ? e : 1 - e) : 1 }
    win.age = time - (show.spans.find(([app, f, t]) => app === a.app && time >= f - 1 && time <= t + 1)?.[1] ?? 0); wins.push(win)
  }
  const c = ease(clamp(u / Math.min(1000, s.end - s.t), 0, 1)), v = s.view0, n = s.view1
  return { wins, mouse, view: { x: lerp(v.x, n.x, c), y: lerp(v.y, n.y, c), z: lerp(v.z, n.z, c) } }
}

/* ---------- drawing ---------- */
const FONT = '"Cue Sans", sans-serif'
function box(c, x, y, w, h, r, fill) { c.beginPath(); c.roundRect(x, y, Math.max(0, w), Math.max(0, h), r); c.fillStyle = fill; c.fill() }
function words(c, text, x, y, size, fill, weight = 500, align = 'left') { c.font = `${weight} ${size}px ${FONT}`; c.fillStyle = fill; c.textAlign = align; c.fillText(text, x, y) }
const LINES = [['> places, please', 500], ['Windows standing by', 1300], ['Mouse standing by', 1600], ['Camera standing by', 1900]]
const split = (c, a) => { box(c, a.x, a.y + 34, a.w, a.h - 34, [0, 0, 9, 9], '#faf8fb'); box(c, a.x, a.y + 34, a.w * .28, a.h - 34, [0, 0, 0, 9], '#efecf2') }
const INSIDE = {
  terminal(c, a) {
    box(c, a.x, a.y + 34, a.w, a.h - 34, [0, 0, 9, 9], '#1f1d2e')
    LINES.forEach(([t, from], i) => { const n = i ? (a.age > from ? t.length : 0) : clamp(Math.floor((a.age - from) / 42), 0, t.length); if (n) words(c, t.slice(0, n), a.x + 28, a.y + 84 + i * 42, 26, i ? '#9fb0dc' : '#ffffff', i ? 450 : 600) })
    if (a.age % 1000 < 550 && a.age > 1900) box(c, a.x + 28, a.y + 84 + 4 * 42 - 22, 13, 27, 1, '#ffbe55')
  },
  browser(c, a) {
    box(c, a.x, a.y + 34, a.w, a.h - 34, [0, 0, 9, 9], '#f5f6fb'); box(c, a.x, a.y + 34, a.w, 36, 0, '#ece8f0'); box(c, a.x + 14, a.y + 41, a.w * .62, 22, 11, '#fff')
    words(c, 'example.com', a.x + 28, a.y + 57, 14, '#4a5680')
    const x = a.x + 40, w = a.w - 80; words(c, 'Now showing', x, a.y + 134, Math.min(46, a.w * .066), '#1c2850', 700)
    for (let i = 0; i < 3; i++) box(c, x, a.y + 160 + i * 22, w * [.55, .5, .32][i], 9, 4, '#bfc8df')
    box(c, x, a.y + 240, 130, 38, 7, '#ffbe55'); words(c, 'Open', x + 65, a.y + 265, 17, '#1d1503', 650, 'center')
    if (a.h > 380) for (let i = 0; i < 3; i++) box(c, x + i * (w / 3 + 4), a.y + 306, w / 3 - 12, a.h - 334, 5, ['#8fa4d8', '#b99bcf', '#e8b08c'][i])
  },
  files(c, a) {
    split(c, a); for (let i = 0; i < 5 && 60 + i * 30 < a.h; i++) box(c, a.x + 16, a.y + 58 + i * 28, a.w * .17, 8, 4, i ? '#c3bccd' : '#ffbe55')
    for (let i = 0; i < Math.min(6, Math.floor((a.h - 60) / 56)); i++) { const x = a.x + a.w * .28 + 20, y = a.y + 54 + i * 56; box(c, x, y + 4, 34, 26, 3, '#ffbe55'); box(c, x, y, 16, 8, 2, '#ffbe55'); box(c, x + 50, y + 4, a.w * .3, 9, 4, '#4a4557'); box(c, x + 50, y + 20, a.w * .42, 7, 3, '#c3bccd') }
  },
  guides(c, a) {
    split(c, a); for (let i = 0; i < 6 && 70 + i * 28 < a.h; i++) box(c, a.x + 16, a.y + 58 + i * 28, a.w * .19, 8, 4, i ? '#c3bccd' : '#7f76bd')
    box(c, a.x + a.w * .33, a.y + 62, a.w * .4, 22, 5, '#4a4557'); for (let i = 0; 114 + i * 22 < a.h - 14; i++) box(c, a.x + a.w * .33, a.y + 106 + i * 22, a.w * [.58, .55, .6, .3][i % 4], 8, 4, '#cbc4d4')
  },
  settings(c, a) {
    box(c, a.x, a.y + 34, a.w, a.h - 34, [0, 0, 9, 9], '#faf8fb')
    ;['#2c3f7a', '#4a4a50', '#2f5a48', '#6b3350', '#dfe4f2'].forEach((f, i) => box(c, a.x + 24 + i * (a.w - 40) / 5, a.y + 62, (a.w - 40) / 5 - 12, 54, 6, f)); for (let i = 0; 156 + i * 34 < a.h - 14; i++) box(c, a.x + 24, a.y + 144 + i * 34, a.w * [.6, .45, .52][i % 3], 9, 4, '#cbc4d4')
  },
  note(c, a) { box(c, a.x, a.y + 34, a.w, a.h - 34, [0, 0, 9, 9], '#eef1fa'); for (let i = 0; 76 + i * 22 < a.h; i++) box(c, a.x + 24, a.y + 60 + i * 22, a.w * [.7, .8, .5, .76][i % 4], 8, 4, '#8b98bd') },
  cuelight(c, a, paint) {
    box(c, a.x, a.y + 34, a.w, a.h - 34, [0, 0, 9, 9], '#faf8fb'); const h = Math.min((a.w - 28) * 9 / 16, a.h * .6), w = h * 16 / 9, x = a.x + (a.w - w) / 2
    c.save(); c.beginPath(); c.rect(x, a.y + 46, w, h); c.clip(); paint(c, x, a.y + 46, w, h); c.restore()
    box(c, x + w * .2, a.y + 46 + h * .24, w * .4, h * .46, 4, '#10172c'); box(c, x + w * .42, a.y + 46 + h * .38, w * .38, h * .44, 4, '#f4f5fa')
    ;['#a96f3a', '#4d5a88', '#6079be'].forEach((f, i) => { const y = a.y + 64 + h + i * 20; if (y < a.y + a.h - 16) box(c, a.x + 60 + [80, 0, 30][i], y, a.w * [.3, .8, .55][i], 13, 3, f) })
  },
}
function windowOn(c, a, front, paint) {
  c.save(); c.globalAlpha = a.alpha ?? 1
  if (a.app === 'title') { c.fillStyle = 'rgba(38,30,66,.45)'; c.fillRect(-4000, -4000, 12000, 12000); words(c, 'Cue the desktop', a.x + a.w / 2, a.y + a.h * .68, a.h * .72, '#fff', 700, 'center'); c.restore(); return }
  if (a.alpha != null) { const s = .9 + .1 * a.alpha; c.translate(a.x + a.w / 2, a.y + a.h / 2); c.scale(s, s); c.translate(-a.x - a.w / 2, -a.y - a.h / 2) }
  c.shadowColor = 'rgba(8,12,30,.5)'; c.shadowBlur = 36; c.shadowOffsetY = 12; box(c, a.x, a.y, a.w, a.h, 9, a.app === 'terminal' ? '#34314a' : '#e6e1ea'); c.shadowColor = 'transparent'
  c.beginPath(); c.roundRect(a.x, a.y, a.w, a.h, 9); c.clip()
  INSIDE[a.app]?.(c, a, paint)
  c.beginPath(); c.arc(a.x + 19, a.y + 17, 5, 0, 7); c.fillStyle = front ? '#f3a53f' : '#a9a1b5'; c.fill(); words(c, NAMES[a.app], a.x + 34, a.y + 22, 15, a.app === 'terminal' ? '#e9e5f2' : front ? '#2a2733' : '#7c7588', 600)
  c.strokeStyle = '#8d859b'; c.lineWidth = 1.6; const x = a.x + a.w - 20, y = a.y + 17; c.beginPath(); c.moveTo(x - 4, y - 4); c.lineTo(x + 4, y + 4); c.moveTo(x + 4, y - 4); c.lineTo(x - 4, y + 4); c.stroke(); c.restore()
}
const ARROW = [[0, 0], [0, 19], [4.6, 14.8], [7.6, 21.6], [10.6, 20.3], [7.7, 13.6], [14, 13.6]]

/** The player: a canvas, a play button, and a timeline whose playhead can be dragged. */
export class Player {
  constructor({ canvas, button, clock, seek, tracks, timeline }) {
    Object.assign(this, { canvas, button, clock, seek, tracks, timeline, time: 0, playing: false, follow: true, wall: new Image() })
    this.wall.onload = () => this.draw(); this.wall.src = getComputedStyle(document.querySelector('.set')).backgroundImage.match(/url\("(.+?)"\)/)?.[1] ?? ''
    button.addEventListener('click', () => this.playing ? this.pause() : this.play())
    seek.addEventListener('input', () => { this.pause(); this.time = Number(seek.value); this.draw() })
    new ResizeObserver(() => this.draw()).observe(canvas); document.fonts?.ready.then(() => this.draw())
  }
  load(scene, time = 0) {
    this.show = compile(scene); this.time = Math.min(time, this.show.length); this.seek.max = Math.max(1, Math.round(this.show.length)); this.button.disabled = this.seek.disabled = !this.show.length
    this.tracks.replaceChildren(...this.show.tracks.map(r => {
      const row = document.createElement('div'), name = document.createElement('span'), lane = document.createElement('div'); row.className = 'track'; row.dataset.kind = r.kind; name.textContent = r.name; lane.className = 'lane'
      for (const [a, b] of r.spans) { const s = document.createElement('i'); s.style.left = a / this.show.length * 100 + '%'; s.style.width = (b - a) / this.show.length * 100 + '%'; lane.append(s) }
      row.append(name, lane); return row
    }))
    this.draw()
  }
  play() {
    if (!this.show?.length || this.playing) return
    if (this.time >= this.show.length - 1) this.time = 0
    this.playing = true; this.label(); let last = performance.now()
    const tick = now => { if (!this.playing) return; this.time = Math.min(this.show.length, this.time + Math.max(0, now - last)); last = now; this.draw(); this.time >= this.show.length ? this.pause() : requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  }
  pause() { this.playing = false; this.label() }
  label() { this.button.querySelector('use').setAttribute('href', this.playing ? '#i-pause' : '#i-play'); this.button.querySelector('span').textContent = this.playing ? 'Pause' : 'Play' }
  draw() {
    const { canvas, show } = this; if (!show || !canvas.clientWidth) return
    const stamp = t => `${Math.floor(t / 60000)}:${(t / 1000 % 60).toFixed(1).padStart(4, '0')}`
    this.clock.textContent = `${stamp(this.time)} of ${stamp(show.length)}`; this.seek.value = this.time; this.seek.setAttribute('aria-valuetext', stamp(this.time)); this.timeline.style.setProperty('--at', show.length ? this.time / show.length : 0)
    const d = Math.min(2, devicePixelRatio || 1), W = Math.round(canvas.clientWidth * d), H = Math.round(canvas.clientHeight * d); if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
    const c = canvas.getContext('2d'), css = getComputedStyle(document.documentElement), sky = ['--sky-1', '--sky-2', '--sky-3'].map(v => css.getPropertyValue(v).trim())
    const paint = (c, x, y, w, h) => { const i = this.wall; if (i.complete && i.naturalWidth) { const k = Math.max(w / i.naturalWidth, h / i.naturalHeight), sw = w / k, sh = h / k; c.drawImage(i, (i.naturalWidth - sw) / 2, (i.naturalHeight - sh) / 2, sw, sh, x, y, w, h); return } const g = c.createLinearGradient(x, y, x + w * .3, y + h); g.addColorStop(0, sky[0]); g.addColorStop(.55, sky[1]); g.addColorStop(1, sky[2]); c.fillStyle = g; c.fillRect(x, y, w, h) }
    const f = at(show, this.time), z = this.follow ? f.view.z : 1, s = Math.min(W / show.w, H / show.h) * z, half = { x: W / 2 / s, y: H / 2 / s }
    const aim = (v, half, full) => half * 2 >= full ? full / 2 : clamp(v, half, full - half), x = aim(f.view.x, half.x, show.w), y = aim(f.view.y, half.y, show.h)
    const fw = Math.max(show.w, W / (s / z)), fh = Math.max(show.h, H / (s / z)); c.setTransform(s, 0, 0, s, W / 2 - x * s, H / 2 - y * s); paint(c, (show.w - fw) / 2, (show.h - fh) / 2, fw, fh)
    f.wins.forEach((a, i) => windowOn(c, a, i === f.wins.length - 1, paint))
    const m = f.mouse, k = show.w / 1600 * 1.7 * (m.down ? .88 : 1); if (m.down) { c.beginPath(); c.arc(m.x, m.y, 20 * k, 0, 7); c.fillStyle = 'rgba(255,190,85,.35)'; c.fill() }
    c.save(); c.translate(m.x, m.y); c.scale(k, k); c.beginPath(); ARROW.forEach(([a, b], i) => i ? c.lineTo(a, b) : c.moveTo(a, b)); c.closePath(); c.lineJoin = 'round'; c.lineWidth = 3; c.strokeStyle = '#fff'; c.stroke(); c.fillStyle = '#18223f'; c.fill(); c.restore()
  }
}

/** The opening show. */
export function opening() {
  const steps = [], term = { app: 'terminal', x: 190, y: 130, w: 700, h: 400 }, web = { app: 'browser', x: 560, y: 300, w: 760, h: 480 }, moved = { ...web, x: 780, y: 340 }, wide = { ...web, x: 250, y: 130, w: 1100, h: 640 }
  let now = []; const go = (kind, app, after, more = {}) => { steps.push({ kind, app, before: now, after, ...more }); now = after }
  const drag = (a, b, ms, px, py) => Array.from({ length: 31 }, (_, i) => { const p = i / 30, e = ease(p), arc = Math.sin(p * Math.PI) * -46, r = mix(a, b, e); return [p * ms, r.x, r.y + arc, r.w, r.h, px + r.x - a.x, py + r.y - a.y + arc] })
  go('open', 'terminal', [term], { at: { x: 800, y: 700 }, hold: 2600 })
  go('open', 'browser', [term, web], { at: { x: 860, y: 640 }, hold: 900, wide: true })
  go('move', 'browser', [term, moved], { at: { x: 900, y: 317 }, path: drag(web, moved, 1300, 900, 317), hold: 500, wide: true })
  go('focus', 'terminal', [moved, term], { at: { x: 420, y: 400 }, hold: 300 })
  go('close', 'terminal', [moved], { at: { x: term.x + term.w - 20, y: term.y + 17 }, hold: 300 })
  go('size', 'browser', [wide], { at: { x: 1000, y: 357 }, hold: 1300 })
  go('close', 'browser', [], { at: { x: wide.x + wide.w - 20, y: wide.y + 17 }, hold: 100, wide: true })
  go('open', 'title', [{ app: 'title', x: 200, y: 330, w: 1200, h: 210 }], { hold: 1900, wide: true })
  return { w: 1600, h: 900, steps }
}
