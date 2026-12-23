/** What the desktop app knows about newer versions of itself. manual: this system leaves the last step to the person. back: the version is an earlier, finished one that the person asked to return to. */
export type Update = { current: string; state: 'idle' | 'checking' | 'latest' | 'loading' | 'ready' | 'failed'; version: string; percent: number; detail: string; manual: boolean; back: boolean }

const VERSION = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-beta\.(\d{1,6}))?$/
export const isBeta = (v: string) => VERSION.exec(v)?.[4] !== undefined
/** Whether version a is newer than b. Anything that isn't a version number is never newer. A test version, such as 0.3.0-beta.1, comes before the finished one. */
export function newer(a: string, b: string) {
  const read = (v: string) => { const m = VERSION.exec(v); return m && [+m[1], +m[2], +m[3], m[4] === undefined ? Infinity : +m[4]] }, x = read(a), y = read(b)
  if (!x || !y) return false
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}
/** The newest release, test versions included, that has the list this system needs. Returns its tag. */
export function newestTag(releases: unknown, list: string) {
  let best = ''
  for (const r of Array.isArray(releases) ? releases : []) {
    const tag = String(r?.tag_name ?? '')
    if (r?.draft || !tag.startsWith('v') || !VERSION.test(tag.slice(1)) || !Array.isArray(r.assets) || !r.assets.some((a: { name?: unknown }) => a?.name === list)) continue
    if (!best || newer(tag.slice(1), best.slice(1))) best = tag
  }
  return best
}

/** Reads the small list published beside the installers: the version, and each file's name, SHA-512 and size. */
export function readFeed(text: string) {
  const version = /^version:\s*['"]?([\w.-]+)['"]?\s*$/m.exec(text)?.[1] ?? ''
  const files = [...text.matchAll(/^\s*- url:\s*['"]?([\w.-]+)['"]?\s*\n\s+sha512:\s*['"]?([A-Za-z0-9+/=]+)['"]?\s*\n\s+size:\s*(\d+)/gm)].map(m => ({ name: m[1], sha512: m[2], size: +m[3] }))
  return { version, files }
}
