// Answers /releases.json with the newest stable and beta versions. Cloudflare runs this, so a new release shows up by itself.
// It reads GitHub's public release feed and the small lists beside the installers. GitHub's API would be simpler,
// but it allows 60 questions an hour for each internet address, which people on a shared connection quickly use up.
const REPO = 'https://github.com/spoonancer/cuelight/releases', FRESH = 300, KEEP = 7 * 86400

const text = async url => { const r = await fetch(url, { headers: { 'User-Agent': 'Cuelight website' }, signal: AbortSignal.timeout(8000) }); if (r.status === 404) return null; if (!r.ok) throw new Error(`${url} gave ${r.status}`); return r.text() }
const parts = v => { const m = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(v); return m && [+m[1], +m[2], +m[3], m[4] === undefined ? Infinity : +m[4]] }
const order = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1; return 0 }

/** One release, from the lists its installers come with. from is where its files are, or null when it has none. */
async function release(from) {
  const [mac, win] = await Promise.all([text(from + 'latest-mac.yml'), text(from + 'latest.yml')]), version = /^version:\s*['"]?([\w.-]+)/m.exec(mac ?? win ?? '')?.[1]
  if (!version || !parts(version)) return null
  const file = (list, end) => { const m = [...(list ?? '').matchAll(/- url:\s*['"]?([\w.-]+)['"]?\s*\n\s+sha512:.*\n\s+size:\s*(\d+)/g)].find(m => m[1].endsWith(end)); return m && { url: `${REPO}/download/v${version}/${m[1]}`, size: +m[2] } }
  return { version, date: /^releaseDate:\s*['"]?([\dT:.Z-]+)/m.exec(mac ?? win)?.[1], mac: file(mac, '.dmg'), win: file(win, '.exe') }
}
async function look() {
  const [feed, stable] = await Promise.all([text(REPO + '.atom'), release(REPO + '/latest/download/')])
  const dates = new Map([...(feed ?? '').matchAll(/<entry>\s*<id>[^<]*\/v([\w.-]+)<\/id>\s*<updated>([^<]+)/g)].filter(m => parts(m[1])).map(m => [m[1], m[2]])), betas = [...dates.keys()].filter(v => v.includes('-')).sort(order).reverse()
  let beta = null; for (const v of betas.slice(0, 3)) if (beta = await release(`${REPO}/download/v${v}/`)) break
  for (const r of [stable, beta]) if (r) r.date = dates.get(r.version) ?? r.date
  return { stable, beta }
}

export async function onRequestGet({ request, waitUntil }) {
  const cache = caches.default, at = name => new Request(new URL('/releases.json?' + name, request.url)), hit = await cache.match(at('fresh')); if (hit) return hit
  const answer = (body, age) => new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${age}`, 'X-Content-Type-Options': 'nosniff' } })
  try {
    const found = await look(); if (!found.stable) throw new Error('no stable release found')
    const body = JSON.stringify(found); waitUntil(Promise.all([cache.put(at('fresh'), answer(body, FRESH)), cache.put(at('last'), answer(body, KEEP))])); return answer(body, 60)
  } catch (e) {
    console.error('Releases:', e.message)
    // GitHub is having trouble: the last good answer is better than none.
    const last = await cache.match(at('last')); return last ? answer(await last.text(), 60) : new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  }
}
