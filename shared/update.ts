/** What the desktop app knows about newer versions of itself. manual: this system leaves the last step to the person. */
export type Update = { current: string; state: 'idle' | 'checking' | 'latest' | 'loading' | 'ready' | 'failed'; version: string; percent: number; detail: string; manual: boolean }

/** Whether version a is newer than b. Anything that isn't a plain version number is never newer. A test version, such as 0.3.0-beta.1, comes before the real one. */
export function newer(a: string, b: string) {
  const read = (v: string) => /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(v)?.slice(1).map(Number), test = /-beta\.\d+$/, x = read(a), y = read(b.replace(test, ''))
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return test.test(b)
}

/** Reads the small list published beside the installers: the version, and each file's name, SHA-512 and size. */
export function readFeed(text: string) {
  const version = /^version:\s*['"]?([\w.-]+)['"]?\s*$/m.exec(text)?.[1] ?? ''
  const files = [...text.matchAll(/^\s*- url:\s*['"]?([\w.-]+)['"]?\s*\n\s+sha512:\s*['"]?([A-Za-z0-9+/=]+)['"]?\s*\n\s+size:\s*(\d+)/gm)].map(m => ({ name: m[1], sha512: m[2], size: +m[3] }))
  return { version, files }
}
