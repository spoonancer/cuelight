// The newest versions. functions/releases.json.js looks them up on GitHub.
export const RELEASES = 'https://github.com/spoonancer/cuelight/releases'
export const LATEST = RELEASES + '/latest'

const get = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error(String(r.status)); return r.json() }
const size = n => n >= 1e9 ? (n / 1e9).toFixed(1) + '\u00a0GB' : Math.round(n / 1e6) + '\u00a0MB'
const file = f => f && f.url.startsWith(RELEASES + '/download/') ? { url: f.url, size: size(f.size) } : undefined
const tidy = r => ({ version: r.version, date: new Date(r.date).toLocaleDateString('en-US', { dateStyle: 'medium' }), mac: file(r.mac), win: file(r.win) })

/** Below zero when version a is older than b. A beta comes before the stable version of the same number. */
export function compare(a, b) {
  const [x, y] = [a, b].map(v => { const [main, pre] = v.split('-'); return [...main.split('.').map(Number), pre ? 0 : 1, Number(pre?.match(/\d+$/)?.[0] ?? 0)] })
  for (let i = 0; i < 5; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

let asked
/** { stable, beta }. Each is undefined when the versions can't be looked up, and beta is null when there is none. */
export function releases() {
  asked ??= get('/releases.json').then(r => ({ stable: r.stable ? tidy(r.stable) : undefined, beta: r.beta ? tidy(r.beta) : null })).catch(() => { asked = undefined; return {} })
  return asked
}

/** Points download links at the newest files, and removes beta labels from features that have reached the stable version. */
export async function fill(root) {
  if (!root.querySelector('[data-dl],[data-dl-info],[data-since]')) return
  const { stable } = await releases(); if (!stable) return
  for (const a of root.querySelectorAll('[data-dl]')) if (stable[a.dataset.dl]) a.href = stable[a.dataset.dl].url
  for (const s of root.querySelectorAll('[data-dl-info]')) { const f = stable[s.dataset.dlInfo]; if (f) s.textContent = `Version ${stable.version}, ${f.size}` }
  for (const s of root.querySelectorAll('[data-since]')) if (compare(stable.version, s.dataset.since) >= 0) s.remove()
}
