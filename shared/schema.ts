import { z } from 'zod'

/** All times are seconds, all positions are stage pixels, and x/y is the centre of a layer. */

export const EASES = ['linear', 'in', 'out', 'inOut', 'spring', 'back'] as const
export const MOTIONS = ['none', 'fade', 'pop', 'rise', 'drop', 'slide-left', 'slide-right', 'zoom', 'whip', 'spin', 'glitch', 'unfold'] as const
export const EFFECTS = ['pulse', 'shake', 'bounce', 'wiggle', 'glitch', 'flash'] as const
export const REVEALS = ['none', 'type', 'words', 'letters', 'lines'] as const
export const FONTS = ['sans', 'mono', 'serif', 'poster'] as const
export const ANIMATABLE = ['x', 'y', 'scale', 'rotation', 'opacity', 'w', 'h', 'scroll'] as const
export const LAYER_TYPES = ['text', 'image', 'video', 'terminal', 'browser', 'chat', 'code', 'notification', 'shape', 'cursor', 'captions'] as const

const num = z.number().finite()
const pos = num.min(0)
const id = z.string().regex(/^[\w-]{1,64}$/, 'ids use letters, numbers, - and _')
export const color = z.string().regex(/^(#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\([\d\s.,%/]+\)|transparent)$/i, 'use a hex or rgb() colour')
const ease = z.enum(EASES)

const motion = z.strictObject({
  preset: z.enum(MOTIONS).default('none'),
  duration: num.min(0.01).max(10).default(0.5),
})
const effect = z.strictObject({
  preset: z.enum(EFFECTS),
  at: pos.describe('seconds after the layer starts'),
  duration: num.min(0.01).max(30).default(0.5),
  strength: num.min(0).max(5).default(1),
})
const animation = z.strictObject({
  prop: z.enum(ANIMATABLE),
  at: pos.describe('seconds after the layer starts; the value holds until then'),
  duration: pos.default(0.6),
  to: num.describe('value to arrive at, then hold'),
  ease: ease.default('inOut'),
})

const base = {
  id,
  name: z.string().max(120).default(''),
  track: z.string().default('').describe('the picture track it is on. Leave out to have one chosen; layers on higher tracks are drawn over lower ones'),
  start: pos.default(0),
  duration: num.min(0.05).max(7200).default(4),
  trim: pos.default(0).describe('seconds of the layer\'s own content skipped at its start; set by splitting and left-edge trims'),
  x: num.default(960),
  y: num.default(540),
  scale: num.min(0).max(50).default(1),
  rotation: num.default(0).describe('degrees'),
  opacity: num.min(0).max(1).default(1),
  hidden: z.boolean().default(false),
  space: z.enum(['world', 'screen']).default('world').describe('screen layers ignore the camera; use for captions'),
  enter: motion.default({ preset: 'none', duration: 0.5 }),
  exit: motion.default({ preset: 'none', duration: 0.4 }),
  effects: z.array(effect).max(200).default([]),
  animations: z.array(animation).max(500).default([]),
}
const size = (w: number, h: number) => ({ w: num.min(1).max(20000).default(w), h: num.min(1).max(20000).default(h) })
const theme = z.enum(['dark', 'light'])

const text = z.strictObject({
  ...base, type: z.literal('text'),
  text: z.string().max(5000).default('Your text'),
  font: z.enum(FONTS).default('sans'),
  size: num.min(4).max(1000).default(96),
  weight: z.union([z.literal(400), z.literal(600), z.literal(800)]).default(800).describe('sans and mono only'),
  color: color.default('#ffffff'),
  align: z.enum(['left', 'center', 'right']).default('center'),
  lineHeight: num.min(0.5).max(3).default(1.12),
  letterSpacing: num.min(-50).max(100).default(0),
  maxWidth: num.min(0).max(20000).default(1500).describe('wraps past this width; 0 never wraps'),
  reveal: z.enum(REVEALS).default('none'),
  revealSpeed: num.min(0).max(500).default(0).describe('characters, words or lines per second; 0 picks a comfortable speed'),
  background: color.default('transparent').describe('box behind the text'),
  padding: num.min(0).max(500).default(0),
  radius: num.min(0).max(500).default(12),
  shadow: z.boolean().default(false),
})
const image = z.strictObject({
  ...base, type: z.literal('image'), ...size(960, 540),
  assetId: z.string().default(''),
  fit: z.enum(['contain', 'cover']).default('contain'),
  radius: num.min(0).max(1000).default(0),
  shadow: z.boolean().default(false),
})
const video = z.strictObject({
  ...base, type: z.literal('video'), ...size(1120, 678),
  assetId: z.string().default(''),
  look: z.enum(['window', 'plain', 'webcam']).default('window').describe('window has a title bar; webcam has a REC badge and timer'),
  title: z.string().max(200).default(''),
  fit: z.enum(['contain', 'cover']).default('cover'),
  radius: num.min(0).max(1000).default(16),
  speed: num.min(0.1).max(10).default(1),
  volume: num.min(0).max(4).default(1),
})
const terminal = z.strictObject({
  ...base, type: z.literal('terminal'), ...size(1100, 640),
  title: z.string().max(200).default('Terminal'),
  prompt: z.string().max(100).default('~ $'),
  lines: z.array(z.strictObject({
    text: z.string().max(2000),
    kind: z.enum(['command', 'output', 'success', 'error', 'dim']).default('output'),
    delay: pos.default(0.15).describe('pause before this line begins'),
  })).max(500).default([]),
  typingSpeed: num.min(1).max(500).default(22).describe('characters per second for commands'),
  fontSize: num.min(6).max(200).default(28),
  theme: theme.default('dark'),
})
const browser = z.strictObject({
  ...base, type: z.literal('browser'), ...size(1280, 760),
  url: z.string().max(500).default('example.com'),
  tab: z.string().max(200).default('New tab'),
  typeUrl: z.boolean().default(false).describe('type the address before the page appears'),
  blocks: z.array(z.strictObject({
    kind: z.enum(['heading', 'text', 'image', 'button', 'divider', 'space']),
    text: z.string().max(5000).default(''),
    assetId: z.string().default(''),
    height: num.min(0).max(20000).default(0).describe('image or space height; 0 is automatic'),
    color: color.optional(),
  })).max(200).default([]),
  scroll: num.default(0).describe('page scroll in pixels; animatable'),
  fontSize: num.min(6).max(200).default(28),
  theme: theme.default('light'),
})
const chat = z.strictObject({
  ...base, type: z.literal('chat'), ...size(620, 860),
  contact: z.string().max(100).default('Alex'),
  accent: color.default('#2f7cf6'),
  messages: z.array(z.strictObject({
    from: z.enum(['me', 'them']),
    text: z.string().max(2000),
    delay: pos.default(0.6).describe('pause before this message'),
    typing: pos.default(0).describe('seconds of typing dots before it appears'),
  })).max(300).default([]),
  fontSize: num.min(6).max(200).default(30),
  theme: theme.default('light'),
})
const code = z.strictObject({
  ...base, type: z.literal('code'), ...size(1100, 700),
  filename: z.string().max(200).default('main.ts'),
  code: z.string().max(20000).default(''),
  diff: z.boolean().default(false).describe('colour lines beginning with + or -'),
  highlight: z.array(z.number().int().min(1)).max(500).default([]).describe('line numbers kept bright while others dim'),
  typingSpeed: num.min(0).max(1000).default(0).describe('characters per second; 0 shows it all at once'),
  scroll: num.default(0),
  fontSize: num.min(6).max(200).default(26),
  theme: theme.default('dark'),
})
const notification = z.strictObject({
  ...base, type: z.literal('notification'), ...size(560, 130),
  app: z.string().max(100).default('Messages'),
  title: z.string().max(200).default('New message'),
  body: z.string().max(1000).default(''),
  icon: z.string().max(4).default('M').describe('one or two letters'),
  iconColor: color.default('#2f7cf6'),
  fontSize: num.min(6).max(200).default(25),
  theme: theme.default('light'),
})
const shape = z.strictObject({
  ...base, type: z.literal('shape'), ...size(400, 240),
  shape: z.enum(['rect', 'ellipse', 'line', 'arrow']).default('rect').describe('lines and arrows run left to right; use rotation to aim them'),
  fill: color.default('transparent'),
  stroke: color.default('#ffb648'),
  strokeWidth: num.min(0).max(200).default(8),
  radius: num.min(0).max(1000).default(16),
  draw: pos.max(30).default(0.5).describe('seconds to draw the outline on; 0 is instant'),
})
const cursor = z.strictObject({
  ...base, type: z.literal('cursor'),
  size: num.min(8).max(400).default(44),
  style: z.enum(['arrow', 'hand']).default('arrow'),
  moves: z.array(z.strictObject({
    at: pos.describe('seconds after the layer starts'),
    duration: pos.default(0.7),
    x: num.default(0), y: num.default(0),
    action: z.enum(['move', 'click', 'drag', 'close']).default('move').describe('click presses on arrival; drag grabs the target window by its title bar and carries it until its centre is at x/y; close presses the target\'s close button and it leaves'),
    target: z.string().default('').describe('layer id. Needed for drag and close. With click, the cursor goes to its centre and ignores x/y'),
    straight: z.boolean().default(false).describe('true goes in a straight line at an even speed, for recorded paths'),
  })).max(500).default([]).describe('x/y is where the tip points. For drag and close the cursor travels to the window by itself just before "at"'),
  over: z.strictObject({ id: z.string(), x: num, y: num, w: num.min(1), h: num.min(1) }).nullable().default(null).describe('set by screen recordings: positions were made for this layer at this centre and size, so the cursor stays on it when it moves or resizes'),
})

export const CAPTION_LOOKS = ['plain', 'color', 'pop', 'box'] as const
const captions = z.strictObject({
  ...base, type: z.literal('captions'),
  space: z.enum(['world', 'screen']).default('screen').describe('screen layers ignore the camera'),
  words: z.array(z.strictObject({ text: z.string().min(1).max(200), start: pos, end: pos })).max(30000).default([]).describe('made by add_captions. Times are seconds from the start of the layer\'s own content'),
  heard: z.string().max(200000).default('').describe('leave alone. Notes which speech the words came from'),
  look: z.enum(CAPTION_LOOKS).default('color').describe('how the word being said stands out: not at all, in activeColor, in activeColor and a little larger, or on an activeColor box'),
  font: z.enum(FONTS).default('sans'), size: num.min(8).max(600).default(67), weight: z.union([z.literal(400), z.literal(600), z.literal(800)]).default(800),
  color: color.default('#ffffff'), activeColor: color.default('#ffd24a'),
  outline: num.min(0).max(60).default(8).describe('black edge around the letters'), background: color.default('transparent').describe('box behind each caption'),
  uppercase: z.boolean().default(false), perCaption: z.number().int().min(1).max(120).default(32).describe('most letters shown at once'), maxWidth: num.min(50).max(20000).default(1570),
})
export const layerSchemas = { text, image, video, terminal, browser, chat, code, notification, shape, cursor, captions }
export const layerSchema = z.discriminatedUnion('type', [text, image, video, terminal, browser, chat, code, notification, shape, cursor, captions])

export const cameraMoveSchema = z.strictObject({
  id,
  at: pos.describe('timeline seconds when the move begins'),
  duration: pos.default(0.9),
  x: num.default(960).describe('stage point to centre on'),
  y: num.default(540),
  zoom: num.min(0.1).max(20).default(1),
  shake: num.min(0).max(5).default(0).describe('shake that fades out over the move'),
  ease: ease.default('inOut'),
})
export const trackSchema = z.strictObject({
  id, kind: z.enum(['video', 'audio']),
  name: z.string().max(60).default(''),
  /** Made for a clip that needed room. It goes away once it is empty. */
  auto: z.boolean().default(true),
  muted: z.boolean().default(false), hidden: z.boolean().default(false), locked: z.boolean().default(false),
})
export const audioSchema = z.strictObject({
  id,
  name: z.string().max(120).default(''),
  track: z.string().default('').describe('the sound track it is on. Leave out to have one chosen'),
  link: z.string().default('').describe('the video layer this sound was separated from. They move and split together, and are trimmed on their own'),
  assetId: z.string(),
  start: pos.default(0),
  offset: pos.default(0).describe('seconds skipped at the beginning of the file'),
  duration: num.min(0.05).max(7200),
  volume: num.min(0).max(4).default(1),
  voice: z.boolean().default(false).describe('someone is speaking in it'),
  duck: num.min(0).max(40).default(0).describe('for music: how many decibels quieter it gets while someone speaks, in a clip with voice on or in the sound of a video. 14 suits most; 0 is off'),
  fadeIn: pos.default(0),
  fadeOut: pos.default(0),
})
export const markerSchema = z.strictObject({ id, at: pos, name: z.string().max(120).default('Marker') })
export const assetSchema = z.strictObject({
  id, name: z.string(), kind: z.enum(['image', 'audio', 'video']), file: z.string(),
  width: num.optional(), height: num.optional(), duration: num.optional(),
  hasAudio: z.boolean().optional(),
  /** The sound in the library this is a copy of. */
  library: z.string().optional(),
  /** The untouched footage behind a smaller editing copy. Exports read this one whenever the extra detail would show. */
  original: z.strictObject({ file: z.string(), width: num, height: num, hdr: z.boolean().default(false) }).optional(),
})

const evenDim = z.number().int().min(16).max(7680).refine(n => n % 2 === 0, 'must be an even number')
export const settingsSchema = z.strictObject({
  name: z.string().min(1).max(120).default('Untitled'),
  width: evenDim.default(1920),
  height: evenDim.default(1080),
  quality: evenDim.max(4320).default(1080).describe('pixels on the short side of the finished video: 1080, 1440 for 2K, 2160 for 4K. Everything is redrawn sharp at that size, so layouts never change'),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]).default(60),
  duration: num.min(0.1).max(7200).default(30),
  seed: z.number().int().default(1),
  background: z.strictObject({
    colors: z.array(color).min(1).max(5).default(['#1b2a52', '#3b5b8c', '#d98f6c']),
    angle: num.default(120),
    assetId: z.string().default('').describe('image drawn over the gradient, cropped to fill'),
    dim: num.min(0).max(1).default(0),
  }).default({ colors: ['#1b2a52', '#3b5b8c', '#d98f6c'], angle: 120, assetId: '', dim: 0 }),
  desktop: z.strictObject({
    style: z.enum(['mac', 'windows']).default('mac').describe('window buttons and system bar'),
    bar: z.boolean().default(false).describe('show a menu bar or taskbar'),
    clock: z.string().max(40).default('9:41'),
    app: z.string().max(40).default('Finder'),
  }).default({ style: 'mac', bar: false, clock: '9:41', app: 'Finder' }),
})

/** Raise this when saved projects change shape, and add the step to `upgrade` in edits.ts. */
export const FORMAT = 5
export const projectSchema = z.strictObject({
  version: z.literal(FORMAT),
  id,
  settings: settingsSchema,
  layers: z.array(layerSchema).describe('drawn first to last, so the last one is on top'),
  camera: z.array(cameraMoveSchema),
  audio: z.array(audioSchema),
  /** Picture tracks from the bottom of the picture to the top, then sound tracks from the top down. */
  tracks: z.array(trackSchema),
  markers: z.array(markerSchema),
  assets: z.array(assetSchema),
})

export type Project = z.infer<typeof projectSchema>
export type Settings = z.infer<typeof settingsSchema>
export type Layer = z.infer<typeof layerSchema>
export type LayerOf<T extends Layer['type']> = Extract<Layer, { type: T }>
export type CameraMove = z.infer<typeof cameraMoveSchema>
export type AudioClip = z.infer<typeof audioSchema>
export type Track = z.infer<typeof trackSchema>
export type Asset = z.infer<typeof assetSchema>
export type Marker = z.infer<typeof markerSchema>
export type Ease = (typeof EASES)[number]
