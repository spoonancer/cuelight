// The newest versions, read from GitHub in the visitor's browser.
const API = 'https://api.github.com/repos/spoonancer/cuelight/releases'
export const RELEASES = 'https://github.com/spoonancer/cuelight/releases'
export const LATEST = RELEASES + '/latest'

const get = async url => { const r = await fetch(url, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(9000) }); if (!r.ok) throw new Error(String(r.status)); return r.json() }
const size = n => n >= 1e9 ? (n / 1e9).toFixed(1) + '\u00a0GB' : Math.round(n / 1e6) + '\u00a0MB'
const file = (r, end) => { const a = r.assets?.find(a => a.name.endsWith(end) && a.browser_download_url.startsWith(RELEASES + '/download/')); return a && { name: a.name, url: a.browser_download_url, size: size(a.size) } }
const tidy = r => ({ version: String(r.tag_name).replace(/^v/, ''), date: new Date(r.published_at).toLocaleDateString('en-US', { dateStyle: 'medium' }), mac: file(r, '.dmg'), win: file(r, '.exe') })

/** Below zero when version a is older than b. A beta comes before the stable version of the same number. */
export function compare(a, b) {
  const [x, y] = [a, b].map(v => { const [main, pre] = v.split('-'); return [...main.split('.').map(Number), pre ? 0 : 1, Number(pre?.match(/\d+$/)?.[0] ?? 0)] })
  for (let i = 0; i < 5; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

let asked
/** { stable, beta }. Each is undefined when GitHub can't be reached, and beta is null when there is none. */
export function releases() {
  asked ??= Promise.allSettled([get(API + '/latest'), get(API + '?per_page=50')]).then(([one, many]) => {
    if (one.status === 'rejected' || many.status === 'rejected') asked = undefined
    const betas = many.value?.filter(r => r.prerelease && !r.draft).sort((a, b) => b.published_at.localeCompare(a.published_at))
    return { stable: one.value && tidy(one.value), beta: betas && (betas[0] ? tidy(betas[0]) : null) }
  })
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
