/** What the editor and the server both need to know about generated sound, so the price shown is the price checked. */
export type SoundKind = 'effect' | 'music' | 'speech'
export type SoundModel = { id: string; name: string; description: string; rate: number; maxText: number }
export type Voice = { id: string; name: string; detail: string; preview: string; rate: number }
/** Who makes effects and music. All but ElevenLabs write a recipe that Cuelight turns into sound, which costs no credits. */
export const MAKERS = [['elevenlabs', 'ElevenLabs'], ['claude', 'Claude'], ['chatgpt', 'ChatGPT'], ['local', 'Local model']] as const
export type Maker = typeof MAKERS[number][0]
/** The longest sound that can be made from a recipe, in seconds. */
export const CODE_SECONDS = 60
export type SoundPrefs = { /** '' until one is chosen: ElevenLabs if it is connected, otherwise the assistant in use. */ maker: Maker | ''; effectModel: string; musicModel: string; speechModel: string; voice: string; autoEffects: boolean; cap: number }
export type SoundState = {
  account: 'none' | 'checking' | 'ready' | 'error'
  error: string; keyEnd: string
  /** system: kept by the operating system's own key storage. session: forgotten when Cuelight closes. */
  saved: 'system' | 'session'
  tier: string; used: number | null; limit: number | null; resetsAt: number | null
  missing: string[]
  models: SoundModel[]; voices: Voice[]; prefs: SoundPrefs
  /** Real cost per second or character, learned from what ElevenLabs charged earlier. */
  rates: Record<string, number>
  working: { id: string; label: string }[]
  /** Sounds kept for every project, newest first. */
  library: SavedSound[]
}
/** other: a sound the person added themselves. */
export type SavedSound = { id: string; name: string; kind: SoundKind | 'other'; text: string; seconds: number; file: string; made: string; key: string }
export type SoundRequest = { kind: SoundKind; text: string; seconds?: number; model?: string; voice?: string; loop?: boolean; instrumental?: boolean; name?: string }

export const EFFECT_MODELS = [{ id: 'eleven_text_to_sound_v3', name: 'Sound Effects v3' }, { id: 'eleven_text_to_sound_v2', name: 'Sound Effects v2 (ends March 2027)' }]
export const MUSIC_MODELS = [{ id: 'music_v2_5', name: 'Music v2.5' }, { id: 'music_v2', name: 'Music v2' }]
export const EFFECT_SECONDS = [0.5, 30] as const, MUSIC_SECONDS = [3, 600] as const

// ElevenLabs publishes these: 40 credits a second for effects, 200 when it picks the length, and a music allowance for each plan.
const EFFECT_RATE = 40, EFFECT_AUTO = 200
const MUSIC_PER_MINUTE: Record<string, number> = { free: 3334, starter: 750, creator: 824, pro: 910, scale: 904, business: 910 }

export const modelFor = (s: SoundState, r: SoundRequest) => r.model || (r.kind === 'effect' ? s.prefs.effectModel : r.kind === 'music' ? s.prefs.musicModel : s.prefs.speechModel)
export const rateKey = (s: SoundState, r: SoundRequest) => [r.kind, modelFor(s, r), ...(r.kind === 'speech' ? [r.voice || s.prefs.voice] : [])].join(':')
/** The same for two requests that ask for the same thing, so it doesn't have to be paid for twice. */
export const soundKey = (s: SoundState, r: SoundRequest) => JSON.stringify([r.kind, r.text.trim().replace(/\s+/g, ' ').toLowerCase(), r.kind === 'speech' ? null : r.seconds ?? null, modelFor(s, r), r.kind === 'speech' ? r.voice || s.prefs.voice : r.kind === 'music' ? r.instrumental !== false : !!r.loop])
export const savedMatch = (s: SoundState, r: SoundRequest) => { const key = soundKey(s, r); return s.library.find(x => x.key === key) }
/** Every word has to appear in the name or the description. */
export const searchSounds = (list: SavedSound[], find: string) => { const words = find.toLowerCase().split(/\s+/).filter(Boolean); return list.filter(s => { const t = `${s.name} ${s.text}`.toLowerCase(); return words.every(w => t.includes(w)) }) }
const FILLER = new Set(['a', 'an', 'the', 'of', 'and', 'or', 'with', 'for', 'in', 'on', 'to', 'sound', 'sounds', 'effect', 'effects'])
/** Every sound that shares a word with what is wanted, closest first. A saved "button click" is found by "mouse clicks". */
export const closeSounds = (list: SavedSound[], find: string) => {
  const all = find.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean), some = all.filter(w => !FILLER.has(w)), words = (some.length ? some : all).map(w => w.length > 4 ? w.replace(/(ing|es|ed|s|e)$/, '') : w)
  if (!words.length) return list
  return list.map(s => { const name = s.name.toLowerCase(), t = `${name} ${s.text.toLowerCase()}`; return { s, n: words.reduce((n, w) => n + (t.includes(w) ? 1 : 0) + (name.includes(w) ? 0.1 : 0), 0) } }).filter(x => x.n > 0).sort((a, b) => b.n - a.n).map(x => x.s)
}
/** Credits are counted per character, so an emoji counts once. */
export const letters = (t: string) => [...t].length

/** exact: worked out from the rate ElevenLabs gives for this account, or from what it charged for the same kind of sound. */
export function estimate(s: SoundState, r: SoundRequest): { credits: number; exact: boolean } {
  const learned = s.rates[rateKey(s, r)]
  if (r.kind === 'speech') {
    const m = s.models.find(m => m.id === modelFor(s, r)), v = s.voices.find(v => v.id === (r.voice || s.prefs.voice))
    return { credits: Math.ceil(letters(r.text) * (learned ?? (m?.rate ?? 1) * (v?.rate ?? 1))), exact: learned !== undefined || (!!m && v?.rate === 1) }
  }
  if (r.kind === 'music') return { credits: Math.ceil((r.seconds ?? 30) * (learned ?? (MUSIC_PER_MINUTE[s.tier] ?? 910) / 60)), exact: learned !== undefined }
  return r.seconds ? { credits: Math.ceil(r.seconds * (learned ?? EFFECT_RATE)), exact: learned !== undefined } : { credits: EFFECT_AUTO, exact: false }
}
export const remaining = (s: SoundState) => s.used === null || s.limit === null ? null : Math.max(0, s.limit - s.used)
