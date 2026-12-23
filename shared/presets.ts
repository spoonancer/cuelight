/** Styles and characters that come with the app. The person's own are files beside their settings. */
import { castSchema, tokensSchema, type Cast, type Tokens } from './schema.ts'
import { z } from 'zod'

export const SFX_SLOTS = { transition_whoosh: 'Transitions', pop_in: 'Things popping in', hit_accent: 'Big moments', ui_click: 'Clicks' } as const
export const styleSoundSchema = z.strictObject({
  loudness: z.number().min(-40).max(0).default(-14), duck: z.number().min(0).max(40).default(14).describe('decibels music drops under speech'),
  sounds: z.partialRecord(z.enum(Object.keys(SFX_SLOTS) as [keyof typeof SFX_SLOTS]), z.strictObject({ id: z.string().max(80), name: z.string().max(120) })).default({}).describe('sounds of the library, by what they are for'),
})
export type StyleSound = z.infer<typeof styleSoundSchema>
export type SavedStyle = { id: string; name: string; about: string; tokens: Tokens; audio: StyleSound; playbook: string; /** How the video it came from was made, as measured. */ recipe: string; references: string[]; mine: boolean }
type Parts = { colors: Tokens['colors']; headingFont?: string; bodyFont?: string; captions?: object; callout?: object; motion?: object; look?: object | null; shading?: string }
const make = (id: string, name: string, about: string, t: Parts, playbook: string, audio: object = {}): SavedStyle => ({ id, name, about, tokens: tokensSchema.parse({ captions: {}, callout: {}, motion: {}, ...t }), audio: styleSoundSchema.parse(audio), playbook, recipe: '', references: [], mine: false })

export const STYLES: SavedStyle[] = [
  make('clean-demo', 'Clean demo', 'Calm and clear, for showing how something works', { colors: { primary: '#2f6df6', accent: '#ffb020', bg: '#101725', text: '#ffffff' }, captions: { look: 'color' }, motion: { transition: 'fade', stiffness: 150, damping: 20, maxZoom: 2.2 } },
    `# Clean demo\n\n## Pacing\n- One idea per scene. Start something new every 3 to 5 seconds.\n- Let a screen rest for a second before the next move.\n\n## Structure\n- Open with the result, then show how to get there.\n- Zoom in on the thing being used, and back out when it is done.\n\n## Never\n- No shaking, glitches or spins.\n- No more than one callout on screen at a time.`),
  make('street-comedy', 'Street comedy', 'Fast cuts and loud captions, for filmed jokes and interviews', { colors: { primary: '#ff3d5a', accent: '#ffe14d', bg: '#0f0f14', text: '#ffffff' }, headingFont: 'poster', captions: { look: 'spring', font: 'poster', size: 92, uppercase: true, perCaption: 16, tallSize: 124, tallPerCaption: 10, outline: 12 }, callout: { color: '#141414', background: '$accent', radius: 10 }, motion: { transition: 'pop', stiffness: 320, damping: 13, maxZoom: 3 }, look: { contrast: 0.12, saturation: 0.12 } },
    `# Street comedy\n\n## Pacing\n- Cut or punch in every 3 to 5 seconds, and faster in the first 10.\n- Cut pauses, but leave the beat before a punchline.\n\n## Structure\n- Let the next speaker's voice begin before their picture.\n- Show windows, messages and receipts only as proof of what was said.\n- A big sound on the punchline, not on everything.\n\n## Never\n- No 3D spins.\n- Never place text in the bottom 15% of a tall video.`, { duck: 18 }),
  make('late-night', 'Late night', 'Dark, quiet and slow, for stories and true crime', { colors: { primary: '#6c7bd9', accent: '#d8534f', bg: '#0a0c12', text: '#ece7dc' }, headingFont: 'serif', captions: { look: 'plain', font: 'serif', size: 62, color: '#ece7dc', outline: 4 }, callout: { color: '#ece7dc', background: '#1b2030', radius: 4 }, motion: { transition: 'fade', stiffness: 90, damping: 24, maxZoom: 1.8 }, look: { exposure: -0.25, contrast: 0.15, saturation: -0.35, temperature: -0.12, vignette: 0.45, grain: 0.3 } },
    `# Late night\n\n## Pacing\n- Slow pushes of 4 to 8 seconds. Hold on a picture longer than feels natural.\n- Silence before a reveal.\n\n## Structure\n- One picture, one fact. Documents and messages come up as evidence.\n\n## Never\n- No bright colors, bounces or pops.\n- No music with drums under speech.`, { loudness: -16, duck: 16 }),
  make('arcade', 'Arcade', 'Neon and pixels, for games and retro topics', { colors: { primary: '#7a3cff', accent: '#2cf5c4', bg: '#140a2e', text: '#fdf7ff' }, headingFont: 'mono', bodyFont: 'mono', captions: { look: 'box', font: 'mono', size: 60, uppercase: true, perCaption: 22 }, callout: { color: '#140a2e', background: '$accent', radius: 0 }, motion: { transition: 'glitch', stiffness: 260, damping: 12 }, look: { contrast: 0.15, saturation: 0.3, grain: 0.15 }, shading: 'retro' },
    `# Arcade\n\n## Pacing\n- Something moves every 2 seconds. Cut on the beat of the music.\n\n## Structure\n- Titles like a game menu, scores and bars for numbers.\n\n## Never\n- No soft fades or serif letters.`),
  make('storybook', 'Storybook', 'Warm colors and cartoon characters, for telling a story', { colors: { primary: '#e2703a', accent: '#3a9d8f', bg: '#f6e7cb', text: '#3a2a22' }, headingFont: 'serif', captions: { look: 'pop', color: '#ffffff', size: 66 }, callout: { color: '#ffffff', background: '$primary', radius: 40, padding: 34 }, motion: { transition: 'rise', stiffness: 170, damping: 11, maxZoom: 2.4 }, shading: 'toon' },
    `# Storybook\n\n## Pacing\n- One action per line of the story. Let characters react before the next line.\n\n## Structure\n- A character tells it, looking at whatever they talk about.\n- Change the pose or face on every sentence.\n\n## Never\n- No dark backgrounds or glitches.`),
]

export type SavedCharacter = { id: string; name: string; cast: Cast; /** The character this is another outfit of. */ base: string; mine: boolean; files: Partial<Record<string, string>> }
const cast = (id: string, name: string, c: object): SavedCharacter => ({ id, name, cast: castSchema.parse({ name, ...c }), base: '', mine: false, files: {} })
export const CHARACTERS: SavedCharacter[] = [
  cast('host', 'Host', { wear: { hair: { item: 'hair_side', color: '#4a2f24', color2: '#35211a' }, torso_front: { item: 'jacket', color: '$bg', color2: '$accent' } } }),
  cast('reporter', 'Reporter', { skin: '#8d5a3b', bottom: '#25304a', wear: { hair: { item: 'hair_bun', color: '#1c1412' }, neck: { item: 'scarf', color: '$accent', color2: '$primary' }, hand_R: { item: 'microphone', color: '#222736', color2: '#9aa3b5' } } }),
  cast('detective', 'Detective', { skin: '#efc3a0', top: '#8a6b45', bottom: '#3d3328', wear: { head_top: { item: 'fedora', color: '#6b5236', color2: '#2f241a' }, torso_front: { item: 'jacket', color: '#75593a', color2: '#4d3a26' }, face_mouth: { item: 'mustache', color: '#4a3425' }, hand_R: { item: 'magnifier', color: '#c9a24a' } } }),
  cast('gamer', 'Gamer', { skin: '#d9a47c', bottom: '#20222e', wear: { hair: { item: 'hair_spiky', color: '#2b2350' }, head_top: { item: 'headphones', color: '#20222e', color2: '$accent' }, torso_front: { item: 'hoodie', color: '$primary', color2: '#ffffff' } } }),
  cast('royal', 'Royal', { skin: '#f0c9a8', top: '#7a2440', bottom: '#4b1a2e', wear: { hair: { item: 'hair_long', color: '#b0702f' }, head_top: { item: 'crown', color: '#f2c14e', color2: '#d8344f' }, back: { item: 'cape', color: '#a22c48' } } }),
  cast('bean', 'Bean', { rig: 'bean', eyes: 'dot', wear: { head_top: { item: 'party_hat', color: '$accent', color2: '#ffffff' } } }),
]
