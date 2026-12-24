// Builds the website into website/dist. Run: node website/build.ts
// No packages needed. Cloudflare Pages can serve dist as it is.

/** The address the site is published at, without a slash at the end. The only place it is written. */
const CANONICAL = 'https://cuelight.mrgray.online'
/** The guides, in reading order. Each is a file in src/pages. */
const GUIDES = ['getting-started', 'mac', 'windows', 'assistant', 'shortcuts', 'plugins', 'updates']

import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { CHANGES } from '../shared/changes.ts'

const ROOT = import.meta.dirname, SRC = path.join(ROOT, 'src'), DIST = path.join(ROOT, 'dist')
const REPO = 'https://github.com/spoonancer/cuelight', LATEST = REPO + '/releases/latest'
const read = (f: string) => readFile(path.join(SRC, f), 'utf8')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const put = async (f: string, text: string) => { const to = path.join(DIST, f); await mkdir(path.dirname(to), { recursive: true }); await writeFile(to, text) }
const visible = (f: string) => !path.basename(f).startsWith('.')

await rm(DIST, { recursive: true, force: true })

// Scripts, styles and fonts live in a folder named after their contents, so browsers can keep them forever.
const hash = createHash('sha256')
for (const f of (await readdir(path.join(SRC, 'assets'))).filter(visible).sort()) hash.update(f).update(await readFile(path.join(SRC, 'assets', f)))
const ASSETS = '/assets/' + hash.digest('hex').slice(0, 10)
await cp(path.join(SRC, 'assets'), path.join(DIST, ASSETS), { recursive: true, filter: visible })
await cp(path.join(SRC, 'root'), DIST, { recursive: true, filter: visible })

const beta = (since: string) => `<span class="beta" data-since="${since}">In the beta</span>`
const download = (os: string) => `<p class="get"><a class="button" data-dl="${os}" href="${LATEST}">Download for ${os === 'mac' ? 'Mac' : 'Windows'}</a> <span data-dl-info="${os}">From the latest release on GitHub</span></p>`

/** The update log comes from the app's own list. */
const updates = () => CHANGES.map(c => {
  const part = (name: string, items?: string[]) => items?.length ? `<h3>${name}</h3><ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''
  const date = new Date(c.date + 'T12:00:00Z').toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })
  return `<section class="version"><h2 id="v${c.version}">${c.version}</h2><p class="date"><time datetime="${c.date}">${date}</time></p>${part('Added', c.added)}${part('Fixed', c.fixed)}${part('Good to know', c.notes)}</section>`
}).join('\n')

/** SCREENSHOT SPOT: save a fresh picture of the editor as src/editor.jpg (or .webp, .png) and it replaces the drawing. */
const shot = ['webp', 'jpg', 'png'].map(e => 'editor.' + e).find(f => existsSync(path.join(SRC, f)))
if (shot) await cp(path.join(SRC, shot), path.join(DIST, ASSETS, shot))
const editor = shot ? `<figure class="editor"><img src="${ASSETS}/${shot}" alt="The Cuelight editor: media on the left, the video in the middle, its timeline below, and the assistant on the right" loading="lazy"></figure>`
  : `<figure class="editor"><!-- SCREENSHOT SPOT: see build.ts -->${await read('editor.svg')}<figcaption>A drawing of the editor, not a screenshot</figcaption></figure>`

async function page(name: string) {
  const raw = await read(`pages/${name}.html`), head = raw.slice(4, raw.indexOf('-->'))
  const meta = (k: string) => head.match(new RegExp(`^${k}: (.*)$`, 'm'))![1]
  const body = raw.slice(raw.indexOf('-->') + 3).trim().replace(/&(?!\w+;)/g, '&amp;').replace(/ > /g, ' &gt; ')
    .replace(/\{\{beta (.+?)\}\}/g, (_, v) => beta(v)).replace(/\{\{download (.+?)\}\}/g, (_, os) => download(os))
    .replace(/\(?64-bit\)?/g, '<span class="nb">$&</span>').replace('{{updates}}', updates).replace('{{editor}}', () => editor)
  return { name, url: name === 'about' ? '/about/' : `/guides/${name}/`, title: meta('title'), description: meta('description'), body }
}
const about = await page('about'), guides = await Promise.all(GUIDES.map(page)), all = [about, ...guides]

const head = (title: string, description: string, url?: string) => `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${url ? `<link rel="canonical" href="${CANONICAL}${url}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Cuelight">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${CANONICAL}${url}"><meta property="og:image" content="${CANONICAL}/share.jpg">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">` : '<meta name="robots" content="noindex">'}
<meta name="theme-color" content="#19191b">
<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/icon.png">
<link rel="preload" href="${ASSETS}/sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${ASSETS}/site.css">`

const nav = (at: string) => all.map(p => `<li><a href="${p.url}"${p.url === at ? ' aria-current="page"' : ''}>${esc(p.title)}</a></li>`).join('')
const plain = (title: string, description: string, url: string | undefined, article: string) => `<!doctype html>
<html lang="en"><head>
${head(title === about.title ? title : title + ' | Cuelight', description, url)}
<script type="module" src="${ASSETS}/page.js"></script>
</head><body class="plain">
<a class="skip" href="#main">Skip to the text</a>
<header><a class="brand" href="/"><i class="lamp"></i>Cuelight</a><nav aria-label="Site"><a href="/guides/">Guides</a><a href="${REPO}">GitHub</a><a href="${LATEST}">Download</a></nav></header>
<div class="columns"><nav class="contents" aria-label="Guides"><ul>${nav(url ?? '')}</ul></nav>
<main id="main"><article class="doc">${article}</article>
${url ? `<p class="enter"><a href="/${url === '/about/' ? '#about' : url === '/guides/' ? '#guides' : '#guides/' + url.split('/')[2]}">Open this on the Cuelight desktop</a></p>` : ''}</main></div>
<footer><p>Cuelight is free software under the GPL-3 license. It is not made or endorsed by Anthropic, OpenAI or ElevenLabs.</p></footer>
</body></html>
`
for (const p of all) await put(p.url + 'index.html', plain(p.title, p.description, p.url, `<h1>${esc(p.title)}</h1>\n${p.body}`))
const list = (items: typeof all) => `<ul class="guides">${items.map(p => `<li><a href="${p.url}">${esc(p.title)}</a><p>${esc(p.description)}</p></li>`).join('')}</ul>`
await put('guides/index.html', plain('Guides', 'Install Cuelight, make a first video, and work with the assistant.', '/guides/', `<h1>Guides</h1>${list(guides)}`))
await put('404.html', plain('This page doesn’t exist', 'The address may have changed.', undefined, `<h1>This page doesn’t exist</h1><p class="lead">The address may be mistyped, or the page has moved. Go to the <a href="/">start page</a>, or pick one of these:</p>${list(all)}`))

/** macosinstall.txt in the Downloads folder is the Mac guide as plain text, so the two always say the same. */
let step = 0
const note = guides.find(p => p.name === 'mac')!.body.replace(/<p class="get">.*?<\/p>/s, '').replace(/<li><h2[^>]*>/g, () => `\n${++step}. `).replace(/<h2[^>]*>/g, '\n\n').replace(/<\/h2>/g, '\n')
  .replace(/<a href="(https:[^"]+)">(.*?)<\/a>/g, '$2 ($1)').replace(/<\/p>\n?/g, '\n\n').replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim()
await put('downloads/macosinstall.txt', `How to install Cuelight on a Mac\n\n${note}\n`)

// The desktop reads its files from these links, so names and descriptions are only written once.
const topics = [...about.body.matchAll(/<h2 id="(.+?)">(.+?)<\/h2>/g)].map(m => `<a href="/about/#${m[1]}">${m[2]}</a>`).join('')
const library = `<nav id="library" hidden><div data-folder="guides">${guides.map(p => `<a href="${p.url}" title="${esc(p.description)}">${esc(p.title)}</a>`).join('')}</div><div data-folder="about">${topics}</div></nav>`
await put('index.html', (await read('index.html')).replace('{{head}}', () => head('Cuelight, a video editor where the desktop performs', 'A free, open-source video editor for Mac and Windows. Windows open, a mouse drags them, and a camera follows along.', '/')).replace('{{library}}', () => library).replaceAll('{{assets}}', ASSETS).replaceAll('{{latest}}', LATEST).replaceAll('{{repo}}', REPO))

await put('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/guides/', ...all.map(p => p.url)].map(u => `<url><loc>${CANONICAL}${u}</loc></url>`).join('')}</urlset>\n`)
await put('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${CANONICAL}/sitemap.xml\n`)
await put('_headers', `/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://api.github.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cross-Origin-Opener-Policy: same-origin
  Strict-Transport-Security: max-age=31536000

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/downloads/*
  Content-Type: text/plain; charset=utf-8
`)
console.log(`Built ${all.length + 3} pages in website/dist`)
