// The Cuelight desktop: windows, files, a browser, guides, settings, and a recording of what the visitor does with them.
// Everything is kept in memory and is gone when the page closes.
import { releases, compare, fill, RELEASES, LATEST } from './releases.js'
import { Player, opening, NAMES } from './show.js'
import { fluid } from './fluid.js'
import { sign } from './sign.js'

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)]
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) if (v != null && v !== false) k.startsWith('on') ? e.addEventListener(k.slice(2), v) : k in e && typeof v !== 'string' ? e[k] = v : e.setAttribute(k, v)
  e.append(...kids.flat().filter(k => k != null && k !== false)); return e
}
function icon(name) { const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), u = document.createElementNS(ns, 'use'); u.setAttribute('href', '#i-' + name); s.setAttribute('aria-hidden', 'true'); s.append(u); return s }
const outside = { target: '_blank', rel: 'noopener' }
const desk = $('#desk'), bar = $('#bar'), body = document.body, root = document.documentElement, phone = matchMedia('(max-width: 760px)'), REPO = RELEASES.replace('/releases', '')
let calm, letters; const setCalm = v => { calm = v; root.dataset.calm = v ? 'on' : 'off'; if (body.dataset.state === 'in') letters?.start(v) }; setCalm(matchMedia('(prefers-reduced-motion: reduce)').matches)
const library = name => $$(`#library [data-folder=${name}] a`).map(a => ({ name: a.textContent, note: a.title, url: a.getAttribute('href') }))
const guides = library('guides'), topics = library('about')

/* ---------- pages, shared by Browser and Guides ---------- */
const pages = new Map()
function fetchPage(path) {
  if (!pages.has(path)) pages.set(path, fetch(path).then(async r => { if (!r.ok) throw new Error(String(r.status)); return new DOMParser().parseFromString(await r.text(), 'text/html').querySelector('article') }).catch(e => { pages.delete(path); throw e }))
  return pages.get(path)
}
async function showPage(url, into) {
  const [path, spot] = url.split('#'), turn = into.turn = (into.turn ?? 0) + 1
  if (into.path !== path) {
    try { const article = document.importNode(await fetchPage(path), true); if (turn !== into.turn) return; into.replaceChildren(article); into.path = path; fill(into) }
    catch { if (turn !== into.turn) return; into.path = null; into.replaceChildren(el('article', { class: 'doc' }, el('h1', {}, 'This page didn’t load'), el('p', {}, 'Check your connection, then try again.'), el('p', {}, el('button', { class: 'button', onclick: () => showPage(url, into) }, 'Try again')))) }
  }
  const to = spot && into.querySelector('#' + CSS.escape(spot)); into.scrollTop = to ? to.getBoundingClientRect().top - into.getBoundingClientRect().top + into.scrollTop - 24 : 0
}
/** Links inside a window open on the desktop. Everything else opens in a real browser tab. */
document.addEventListener('click', e => {
  const a = e.target.closest?.('.window a[href]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.hasAttribute('data-real')) return
  const href = a.getAttribute('href')
  if (href.startsWith('/#')) { e.preventDefault(); visit(href.slice(2)) }
  else if (/^\/(guides|about)\//.test(href)) { e.preventDefault(); a.closest('.window').dataset.app === 'browser' || !/^\/guides\/./.test(href) ? browse(href) : read(href) }
  else if (/^https:/.test(href) && !href.includes('/releases/download/')) { a.target = '_blank'; a.rel = 'noopener' }
})

/* ---------- windows ---------- */
const wins = new Map()   // app -> { app, el, x, y, w, h, open, min, max }
let order = [], busy = false, lastPoint   // order runs from back to front
const space = () => ({ w: desk.clientWidth, h: desk.clientHeight })
const shown = () => order.filter(w => w.open && !w.min)
const front = () => shown().at(-1)
const rect = w => { const s = space(); return w.max || phone.matches ? { x: 0, y: 0, w: s.w, h: s.h } : { x: w.x, y: w.y, w: w.w, h: w.h } }
const snap = () => shown().map(w => ({ app: w.app, ...rect(w) }))
const say = t => { $('#say').textContent = t }
const point = e => { const r = desk.getBoundingClientRect(); return { x: e.clientX - r.left, y: Math.min(e.clientY - r.top, r.height) } }

const START = { cuelight: [250, 26, 820, 700], files: [300, 90, 840, 520], browser: [270, 40, 900, 680], guides: [310, 62, 900, 660], settings: [480, 100, 480, 580], note: [560, 76, 580, 580] }
function make(app) {
  if (wins.has(app)) return wins.get(app)
  const s = space(), [x, y, w, h] = START[app], name = app === 'note' ? 'macosinstall.txt' : NAMES[app]
  const title = el('button', { class: 'grip', 'aria-label': `${name} window. Arrow keys move it, Shift and arrow keys resize it.` }, el('i', { class: 'lamp' }), el('span', {}, name))
  const control = (kind, label, act) => el('button', { class: 'control ' + kind, 'aria-label': `${label} ${name}`, title: label, onclick: act }, icon(kind))
  const win = { app, name, title, w: Math.min(w, s.w - 40), h: Math.min(h, s.h - 30), open: false, min: false, max: false, body: el('div', { class: 'inside ' + app }) }
  win.x = Math.max(10, Math.min(x, s.w - win.w - 20)); win.y = Math.max(6, Math.min(y, s.h - win.h - 12))
  win.el = el('section', { class: 'window', 'data-app': app, 'aria-label': name, tabIndex: -1, hidden: true },
    el('div', { class: 'titlebar' }, title, control('min', 'Minimize', () => minimize(win)), control('max', 'Fill the desktop with', () => maximize(win)), control('close', 'Close', () => close(win))), win.body,
    ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(d => el('div', { class: 'edge ' + d, 'data-edge': d })))
  win.el.addEventListener('pointerdown', e => {
    const edge = e.target.dataset.edge, control = e.target.closest('.control'), held = !control && e.target.closest('.titlebar')
    if ((edge || held) && e.button === 0 && !win.max && !phone.matches) { e.preventDefault(); win.title.focus({ preventScroll: true, focusVisible: false }); drag(e, win, edge) } else if (front() !== win && !(control && e.target.closest('.titlebar'))) focus(win, point(e))
  }, true)
  win.el.addEventListener('focusin', () => { if (front() !== win && !busy && !lastPoint) focus(win) })
  $('.titlebar', win.el).addEventListener('dblclick', e => { if (!e.target.closest('.control')) maximize(win) })
  title.addEventListener('keydown', e => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!by || win.max || phone.matches) return
    e.preventDefault(); if (e.shiftKey) { win.w += by[0] * 24; win.h += by[1] * 24 } else { win.x += by[0] * 24; win.y += by[1] * 24 }
    fit(win); place(win); record(e.shiftKey ? 'size' : 'move', win)
  })
  desk.append(win.el); wins.set(app, win); APPS[app](win); return win
}
function fit(w) { const s = space(); w.w = Math.min(Math.max(w.w, 320), s.w); w.h = Math.min(Math.max(w.h, 220), s.h); w.x = Math.min(Math.max(w.x, 90 - w.w), s.w - 90); w.y = Math.min(Math.max(w.y, 0), s.h - 40) }
function place(w) { Object.assign(w.el.style, { left: w.x + 'px', top: w.y + 'px', width: w.w + 'px', height: w.h + 'px' }) }
function raise(w) { order = [...order.filter(o => o !== w), w]; refresh() }
function refresh() {
  const top = front()
  order.forEach((w, i) => { w.el.hidden = !w.open || w.min; w.el.style.zIndex = i + 1; w.el.classList.toggle('max', w.max); w.el.classList.toggle('front', w === top) })
  for (const b of $$('[data-launch]', bar)) { const w = wins.get(b.dataset.launch), state = !w?.open ? '' : w === top ? 'front' : 'open'; b.dataset.on = state; b.setAttribute('aria-label', NAMES[b.dataset.launch] + (state === 'front' ? ', in front' : state ? ', open' : '')); if (b.dataset.launch === 'note') b.hidden = !w?.open }
  body.classList.toggle('busy', Boolean(top)); $('#icons').inert = $('#start').inert = Boolean(top) && (phone.matches || top.max); $('.home', bar).hidden = !phone.matches
}
function focus(w, at) { const was = front(); raise(w); if (was !== w) record('focus', w, { at }) }
function open(app, { quiet } = {}) {
  const w = make(app), fresh = !w.open || w.min, was = front(); if (!w.open) { fit(w); place(w) }
  w.open = true; w.min = false; raise(w)
  if (fresh && !calm) w.el.animate([{ opacity: 0, transform: 'scale(.95)' }, { opacity: 1, transform: 'none' }], { duration: 190, easing: 'ease-out' })
  if (fresh || was !== w) { busy = true; w.el.focus({ preventScroll: true, focusVisible: false }); busy = false; if (!quiet) record(fresh ? 'open' : 'focus', w, { at: lastPoint }) }
  if (fresh) say(w.name + ' opened'); return w
}
function leave(w, word) {
  refresh(); record('close', w, { at: lastPoint }); say(`${w.name} ${word}`); if (w.app === 'cuelight') player.pause()
  const next = front(), b = $(`[data-launch=${w.app}]`, bar); (next ? next.el : b.hidden ? $('[data-launch]', bar) : b).focus({ preventScroll: true })
}
function close(w) { w.open = w.min = w.max = false; leave(w, 'closed') }
function minimize(w) { w.min = true; leave(w, 'minimized') }
function maximize(w) { if (phone.matches) return; w.max = !w.max; const b = $('.control.max', w.el), label = w.max ? 'Restore' : 'Fill the desktop with'; b.title = label; b.setAttribute('aria-label', `${label} ${w.name}`); raise(w); record('size', w, { at: lastPoint }) }

document.addEventListener('pointerdown', e => { lastPoint = point(e) }, true)
document.addEventListener('keydown', e => {
  lastPoint = undefined
  if (e.key === 'F6' && body.dataset.state === 'in' && shown().length) { e.preventDefault(); const w = shown()[0]; focus(w); w.title.focus() }
}, true)
function drag(e, w, edge) {
  const wasFront = front() === w, from = point(e), was = rect(w), begun = performance.now(), path = [], s = space(); raise(w); w.el.setPointerCapture(e.pointerId); body.classList.add('dragging')
  const note = p => path.push([performance.now() - begun, w.x, w.y, w.w, w.h, p.x, p.y]); note(from)
  const move = e => {
    const p = point(e), dx = p.x - from.x, dy = p.y - from.y
    if (!edge) { w.x = was.x + dx; w.y = was.y + dy; fit(w) } else {
      if (edge.includes('e')) w.w = Math.max(320, Math.min(was.w + dx, s.w - was.x)); if (edge.includes('s')) w.h = Math.max(220, Math.min(was.h + dy, s.h - was.y))
      if (edge.includes('w')) { w.w = Math.max(320, Math.min(was.w - dx, was.x + was.w)); w.x = was.x + was.w - w.w } if (edge.includes('n')) { w.h = Math.max(220, Math.min(was.h - dy, was.y + was.h)); w.y = was.y + was.h - w.h }
    }
    place(w); note(p)
  }
  const done = () => { w.el.removeEventListener('pointermove', move); w.el.removeEventListener('lostpointercapture', done); body.classList.remove('dragging'); if (path.some(p => Math.abs(p[1] - was.x) + Math.abs(p[2] - was.y) + Math.abs(p[3] - was.w) + Math.abs(p[4] - was.h) > 3)) record(edge ? 'size' : 'move', w, { at: from, path }); else if (!wasFront) record('focus', w, { at: from }) }
  w.el.addEventListener('pointermove', move); w.el.addEventListener('lostpointercapture', done)
}

/* ---------- the recording ---------- */
let steps = [], last = [], player, yours = false
function record(kind, w, more = {}) {
  const before = last, after = last = snap(); if (phone.matches || body.dataset.state !== 'in') return
  steps.push({ kind, app: w.app, before, after, ...more }); if (steps.length > 80) steps.shift()
  $('.replay', bar).hidden = false; if (yours && !player.playing) { loadShow(); player.time = player.show.length; player.draw() }
}
function loadShow(time = 0) { const s = space(); wins.get('cuelight').body.classList.toggle('blank', yours && !steps.length); player.load(yours ? { ...s, steps } : opening(), time) }
function choose(mine) { yours = mine; player.pause(); for (const r of $$('input[name=show]', wins.get('cuelight').body)) r.checked = (r.value === 'yours') === mine; loadShow(!mine && calm ? 3000 : 0) }

/* ---------- apps ---------- */
let enter, openNote, browse = url => { make('browser'); browse(url) }, read = url => { make('guides'); read(url) }
const files = path => { make('files'); enter(path) }, note = () => { make('note'); openNote() }
const APPS = {
  cuelight(w) {
    const canvas = el('canvas', { role: 'img', 'aria-label': 'Drawn windows, a mouse and a camera performing the steps on the timeline below' }), button = el('button', { class: 'button play' }, icon('play'), el('span', {}, 'Play')), clock = el('span', { class: 'clock' }), tracks = el('div', { class: 'tracks' })
    const seek = el('input', { type: 'range', min: '0', max: '1', step: '1', value: '0', 'aria-label': 'Playhead' }), timeline = el('div', { class: 'timeline' }, el('div', { class: 'ruler' }, seek), tracks)
    const pick = (value, text, on) => el('label', {}, el('input', { type: 'radio', name: 'show', value, checked: on, onchange: () => choose(value === 'yours') }), el('span', {}, text))
    w.body.append(
      el('div', { class: 'shows' }, el('fieldset', { class: 'switch' }, el('legend', { class: 'off' }, 'Which show'), pick('opening', 'Opening show', true), pick('yours', 'What you did here')), el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: true, onchange: e => { player.follow = e.target.checked; player.draw() } }), 'Camera follows')),
      el('div', { class: 'picture' }, canvas, el('p', { class: 'none' }, 'Nothing here yet. Move, resize or close a window on this desktop, and it becomes a show.')),
      el('div', { class: 'transport' }, button, clock), timeline,
      el('p', { class: 'about' }, 'A small imitation of Cuelight, made for this page. What you do here is forgotten when you leave. ', el('a', { href: '/#downloads' }, 'Get the real app')))
    wins.set('cuelight', w); player = new Player({ canvas, button, clock, seek, tracks, timeline }); choose(false)
  },

  files(w) {
    const list = el('div', { class: 'list' }), foot = el('p', { class: 'foot', role: 'status' }), where = el('h2', {}), places = el('ul')
    const row = (pic, name, note, act, extra) => { const inner = [icon(pic), el('b', {}, name), note && el('small', {}, note), extra && el('em', {}, extra)]; return el('li', {}, typeof act === 'string' ? el('a', { href: act }, inner) : el('button', { onclick: act }, inner)) }
    const folder = (path, note) => row('folder', FOLDERS[path].name, note, () => enter(path))
    const installers = (r, page) => [['mac', 'Cuelight for Mac', 'Apple silicon'], ['win', 'Cuelight for Windows', 'Windows 10 and 11']].map(([os, name, needs]) => { const f = r?.[os]; return row(os, name, f ? `${needs}, ${f.size}` : needs, f ? f.url : page, f ? 'Download' : 'Open GitHub') })
    const silent = 'GitHub didn’t answer, so these open its releases page instead.'
    // Each folder gives its tiles and a line about them.
    const FOLDERS = {
      '': { name: 'Home', rows: () => [[folder('downloads'), folder('guides'), folder('about'), row('cuelight', 'Cuelight', null, () => LAUNCH.cuelight()), row('code', 'Source code', null, REPO)]] },
      downloads: { name: 'Downloads', rows: async () => { const { stable } = await releases(); return [[...installers(stable, LATEST), row('note', 'macosinstall.txt', 'Read this on a Mac', note), folder('downloads/beta', 'New features early')], stable ? `Version ${stable.version}, released ${stable.date}` : silent] } },
      'downloads/beta': { name: 'Beta', rows: async () => {
        const { stable, beta } = await releases(); if (beta === null) return [[], 'There is no beta right now. The stable version is in Downloads.']
        const old = stable && beta && compare(beta.version, stable.version) < 0
        return [installers(beta, RELEASES), !beta ? silent + ' Betas are marked “Pre-release” there.' : `Version ${beta.version}, released ${beta.date}. ` + (old ? `It is older than the stable version ${stable.version}, so take that one from Downloads instead.` : 'Betas are less tested. A project opened in one may not open in the stable version afterwards, so copy important ones first.')]
      } },
      guides: { name: 'Guides', rows: () => [guides.map(g => row('guides', g.name, null, () => read(g.url)))] },
      about: { name: 'About Cuelight', rows: () => [topics.map(t => row('note', t.name, null, () => browse(t.url)))] },
    }
    let turn = 0
    enter = async path => {
      open('files'); const f = FOLDERS[path], mine = ++turn, up = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : path ? '' : null, inside = w.body.contains(document.activeElement)
      where.replaceChildren(...(up !== null ? [el('button', { class: 'control', 'aria-label': 'Back to ' + FOLDERS[up].name, title: 'Back', onclick: () => enter(up) }, icon('back'))] : []), f.name)
      for (const b of $$('button', places)) b.dataset.path === path ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')
      foot.textContent = ''; let got = f.rows(); if (got.then) { list.replaceChildren(); foot.textContent = 'Looking up the newest version…'; got = await got } if (mine !== turn) return
      const [tiles, line] = got; list.replaceChildren(el('ul', {}, tiles)); list.scrollTop = 0; foot.textContent = line ?? `${tiles.length} items`; if (inside && front() === w && !w.body.contains(document.activeElement)) $('li > button, li > a', list)?.focus({ preventScroll: true })
    }
    places.append(...Object.entries(FOLDERS).map(([p, f]) => el('li', { class: p.includes('/') ? 'deeper' : '' }, el('button', { 'data-path': p, onclick: () => enter(p) }, f.name))))
    w.body.append(el('nav', { class: 'side', 'aria-label': 'Folders' }, places), el('div', { class: 'files-main' }, where, list, foot))
  },

  browser(w) {
    const view = el('div', { class: 'view', tabIndex: 0, role: 'region', 'aria-label': 'Page' }), address = el('span', { class: 'address' }), real = el('a', { class: 'real', 'data-real': '', ...outside }, 'Open in a real tab')
    let past = [], here = -1; const back = el('button', { class: 'control', 'aria-label': 'Back', title: 'Back', onclick: () => go(here - 1) }, icon('back')), next = el('button', { class: 'control', 'aria-label': 'Forward', title: 'Forward', onclick: () => go(here + 1) }, icon('next'))
    const marks = [['/about/', 'About Cuelight'], ['/guides/', 'All guides'], ['/guides/plugins/', 'Plugins'], ['/guides/updates/', 'Update log']].map(([u, t]) => el('a', { href: u }, t))
    const go = i => { here = i; const url = past[i]; back.disabled = i < 1; next.disabled = i >= past.length - 1; address.textContent = location.host + url; real.href = url; for (const m of marks) m.getAttribute('href') === url.split('#')[0] ? m.setAttribute('aria-current', 'page') : m.removeAttribute('aria-current'); showPage(url, view) }
    browse = url => { open('browser'); if (past[here] !== url) past = [...past.slice(0, here + 1), url]; go(past[here] === url ? here : past.length - 1) }
    w.body.append(el('div', { class: 'tools' }, back, next, address, real), el('nav', { class: 'marks', 'aria-label': 'Bookmarks' }, marks), view)
  },

  guides(w) {
    const view = el('div', { class: 'view', tabIndex: 0, role: 'region', 'aria-label': 'Guide' }), links = guides.map(g => el('a', { href: g.url }, g.name))
    read = url => { open('guides'); for (const a of links) a.getAttribute('href') === url.split('#')[0] ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); showPage(url, view) }
    w.body.append(el('nav', { class: 'side', 'aria-label': 'Guides' }, el('ul', {}, links.map(a => el('li', {}, a)))), view)
  },

  note(w) {
    const text = el('pre', { tabIndex: 0, 'aria-label': 'macosinstall.txt' })
    openNote = async () => { open('note'); if (text.textContent) return; try { const r = await fetch('/downloads/macosinstall.txt'); if (!r.ok) throw new Error(String(r.status)); text.textContent = await r.text() } catch { w.body.replaceChildren(el('p', { class: 'notice' }, 'The note didn’t load. The same text is in ', el('a', { href: '/guides/mac/' }, 'Install on a Mac'), '.')) } }
    w.body.append(text)
  },

  settings(w) {
    const theme = (id, name) => el('label', { class: 'swatch' }, el('input', { type: 'radio', name: 'theme', value: id, checked: id === 'graphite', onchange: () => { root.dataset.theme = id; letters?.paint(); player?.draw() } }), el('i', { 'data-theme': id }), el('span', {}, name))
    w.body.append(
      el('fieldset', {}, el('legend', {}, 'Colors'), el('p', {}, 'For everything on this desktop. The app has the same five themes.'), el('div', { class: 'swatches' }, theme('graphite', 'Graphite'), theme('light', 'Light'), theme('midnight', 'Midnight'), theme('forest', 'Forest'), theme('plum', 'Plum'))),
      el('fieldset', {}, el('legend', {}, 'Motion'), el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: calm, onchange: e => setCalm(e.target.checked) }), 'Less motion')),
      el('div', { class: 'keys' }, el('h2', {}, 'Windows without a mouse'), el('p', {}, el('kbd', {}, 'F6'), ' goes to the next window. With its name selected, the arrow keys move it, and ', el('kbd', {}, 'Shift'), ' with the arrow keys resizes it.')),
      el('p', { class: 'hint' }, 'Nothing here is saved. It all goes back to normal when you reload the page.'))
  },
}

/* ---------- desktop and bar ---------- */
const LAUNCH = { cuelight: () => { const first = !wins.has('cuelight'); open('cuelight'); if (first && !calm) setTimeout(() => { if (!player.time && !yours) player.play() }, 500) }, files: () => wins.has('files') ? open('files') : files(''), browser: () => wins.has('browser') ? open('browser') : browse('/about/'), guides: () => wins.has('guides') ? open('guides') : read(guides[0].url), settings: () => open('settings'), note }
$('#icons').append(...[['cuelight', 'Cuelight', LAUNCH.cuelight], ['folder', 'Downloads', () => files('downloads')], ['files', 'Files', () => files('')], ['browser', 'Browser', LAUNCH.browser], ['guides', 'Guides', LAUNCH.guides], ['settings', 'Settings', LAUNCH.settings]].map(([pic, name, act]) => el('li', {}, el('button', { onclick: act }, icon(pic), el('span', {}, name)))))
$('#start').append(el('ul', {}, [['Watch the opening show', LAUNCH.cuelight], ['Get the app', () => files('downloads')], ['Make a first video', () => read(guides[0].url)], ['Move some windows, then play it back', () => { files(''); LAUNCH.guides() }]].map(([text, act]) => el('li', {}, el('button', { onclick: act }, text)))))
bar.append(
  el('button', { class: 'home', hidden: true, onclick: () => { for (const w of shown()) w.min = true; player?.pause(); refresh(); last = snap(); $('#icons button').focus() } }, 'Home'),
  el('div', { class: 'apps' }, Object.keys(LAUNCH).map(app => el('button', { 'data-launch': app, hidden: app === 'note', onclick: () => { const w = wins.get(app); w?.open && w === front() ? minimize(w) : LAUNCH[app]() } }, icon(app), el('span', {}, NAMES[app])))),
  el('button', { class: 'replay', hidden: true, onclick: () => { open('cuelight', { quiet: true }); last = snap(); choose(true); player.play() } }, icon('play'), 'Play back what you did'),
  el('button', { class: 'out', onclick: logout }, 'Back to start'))

/** Opens what an address such as /#downloads/beta or /#guides/plugins points at. */
function visit(spot) {
  if (body.dataset.state !== 'in') login(false)
  if (['downloads', 'downloads/beta', 'guides'].includes(spot)) files(spot)
  else if (spot === 'about') browse('/about/')
  else if (guides.some(g => g.url === `/${spot}/`)) read(`/${spot}/`)
}
/* ---------- the start screen ---------- */
/** The letters on the desktop. Their font has to be there before they can be cut out. */
const ready = Promise.race([document.fonts.load('700 semi-condensed 100px "Cue Sans"', 'Cuelight'), new Promise(r => setTimeout(r, 2500))]).catch(() => {})
function cut() { if (letters === undefined) try { letters = sign($('#sign'), 'Cuelight', () => Boolean(front()) && (phone.matches || front().max)) } catch (e) { letters = null; console.warn('Desktop letters:', e) } }
function stand() { ready.then(() => { cut(); if (body.dataset.state === 'in') letters?.start(calm) }) }
let liquid, resting; try { liquid = fluid($('#fluid'), $('#title')) } catch (e) { console.warn('Start screen:', e) }
function pour() { clearTimeout(resting); if (!liquid) return; body.classList.add('liquid'); calm ? liquid.hold() : (liquid.again(), liquid.start()) }
/** Nobody signs in to anything: this only leaves the start screen. */
function login(show = true) {
  body.dataset.state = 'in'; body.classList.toggle('at-once', !show); $('#login').inert = true; desk.inert = bar.inert = false; refresh()
  if (show && !calm) { const b = $('#enter').getBoundingClientRect(); liquid?.burst(b.left + b.width / 2, b.top + b.height / 2, 3.2) }
  stand(); clearTimeout(resting); resting = setTimeout(() => liquid?.stop(), show && !calm ? 1000 : 0)
  if (!show) return
  history.replaceState(null, '', '#desktop'); say('You are on the desktop')
  if (phone.matches) return $('#icons button').focus({ preventScroll: true })
  steps = []; last = snap(); $('.replay', bar).hidden = true; $('#icons button').focus({ preventScroll: true, focusVisible: false })
}
function logout() {
  player?.pause(); body.classList.remove('at-once'); body.dataset.state = 'out'; pour(); setTimeout(() => { if (body.dataset.state === 'out') letters?.stop() }, 700); $('#login').inert = false; desk.inert = bar.inert = true
  for (const w of wins.values()) w.open = w.min = w.max = false; steps = []; last = []; refresh(); $('.replay', bar).hidden = true; if (player) choose(false); history.replaceState(null, '', location.pathname); $('#enter').focus()
}
const button = $('#enter'); button.setAttribute('role', 'button'); button.addEventListener('click', e => { e.preventDefault(); login() }); button.addEventListener('keydown', e => { if (e.key === ' ') { e.preventDefault(); login() } })

/** The buttons at the bottom of the start screen. The versions come from GitHub, so a new release shows up by itself. */
async function offer() {
  const ua = navigator.userAgent, os = /Windows NT/.test(ua) ? 'win' : /Macintosh/.test(ua) && navigator.maxTouchPoints < 2 ? 'mac' : null   // an iPad also says Macintosh
  const get = $('#get'), early = $('#get-beta'), label = (a, name, note) => { $('b', a).textContent = name; $('small', a).textContent = note }, high = $('#title').getBoundingClientRect().top
  if (!os) { get.href = '/#downloads'; label(get, 'See downloads', 'For Mac and Windows') } else {
    label(get, os === 'mac' ? 'Download for Mac' : 'Download for Windows', 'Latest release')
    const { stable, beta } = await releases(), now = stable?.[os], next = beta?.[os]
    if (now) { get.href = now.url; label(get, $('b', get).textContent, `Version ${stable.version}, ${now.size}`) }
    // A beta is only worth offering while it is ahead of the stable version.
    if (stable && next && compare(beta.version, stable.version) > 0) { early.href = next.url; label(early, 'Download beta', `Version ${beta.version.replace('-beta.', ' beta ')}, ${next.size}`); early.hidden = false }
  }
  if ($('#title').getBoundingClientRect().top !== high) dispatchEvent(new Event('resize'))
}
offer()
const start = () => { const s = decodeURIComponent(location.hash.slice(1)); if (s === 'desktop') { if (body.dataset.state !== 'in') login() } else if (s) visit(s) }
addEventListener('hashchange', start); start()
if (body.dataset.state === 'out') ready.then(() => { cut(); if (body.dataset.state === 'out') pour() })   // cutting the letters takes a moment, so it is done before anything moves
new ResizeObserver(() => { for (const w of wins.values()) { fit(w); place(w) } refresh(); last = snap() }).observe(desk)
