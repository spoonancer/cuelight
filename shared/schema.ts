import { z } from 'zod'

/** All times are seconds, all positions are stage pixels, and x/y is the centre of a layer. */

export const EASES = ['linear', 'in', 'out', 'inOut', 'spring', 'back', 'style'] as const
export const MOTIONS = ['none', 'fade', 'pop', 'rise', 'drop', 'slide-left', 'slide-right', 'zoom', 'whip', 'spin', 'glitch', 'unfold', 'style'] as const
export const EFFECTS = ['pulse', 'shake', 'bounce', 'wiggle', 'glitch', 'flash'] as const
export const REVEALS = ['none', 'type', 'words', 'letters', 'lines'] as const
export const FONTS = ['sans', 'mono', 'serif', 'poster', 'heading', 'body'] as const
export const ANIMATABLE = ['x', 'y', 'scale', 'rotation', 'opacity', 'w', 'h', 'scroll', 'z', 'rotateX', 'rotateY', 'focusX', 'focusY', 'blur'] as const
export const LAYER_TYPES = ['text', 'image', 'video', 'terminal', 'browser', 'chat', 'code', 'notification', 'shape', 'cursor', 'captions', 'adjust', 'character', 'stage'] as const
export const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'add', 'darken', 'lighten', 'soft-light', 'difference'] as const
/** Names a style gives its own values to, used in place of a color. */
export const TOKENS = ['primary', 'accent', 'bg', 'text'] as const

const num = z.number().finite()
const pos = num.min(0)
const id = z.string().regex(/^[\w-]{1,64}$/, 'ids use letters, numbers, - and _')
export const color = z.string().regex(/^(#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\([\d\s.,%/]+\)|transparent|\$(primary|accent|bg|text))$/i, 'use a hex or rgb() colour, or $primary, $accent, $bg or $text from the style')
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

const amt = num.min(-1).max(1).default(0)
export const gradeSchema = z.strictObject({
  exposure: num.min(-4).max(4).default(0).describe('stops brighter or darker'),
  contrast: amt, saturation: amt.describe('-1 is black and white'), temperature: amt.describe('-1 cool to 1 warm'),
  lut: z.string().default('').describe('asset id of an imported .cube file'), lutAmount: num.min(0).max(1).default(1),
  vignette: num.min(0).max(1).default(0), grain: num.min(0).max(1).default(0),
})
const cropSchema = z.strictObject({ left: num.min(0).max(0.98).default(0), top: num.min(0).max(0.98).default(0), right: num.min(0).max(0.98).default(0), bottom: num.min(0).max(0.98).default(0), feather: num.min(0).max(1000).default(0).describe('soft edge in stage pixels') })
const keySchema = z.strictObject({ color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#00b140'), amount: num.min(0).max(1).default(0.35), soft: num.min(0).max(1).default(0.15) })
const pinSchema = z.strictObject({
  id: z.string(), at: num.describe('second of that video file at which the layer sits exactly where it was put'), size: z.boolean().default(false).describe('also grows and shrinks with it'),
  points: z.array(z.tuple([num, num, num, num])).max(30000).describe('[second of the file, x, y, size]; x and y are 0 to 1 across the picture'),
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
  blend: z.enum(BLENDS).default('normal').describe('how it mixes with what is below'),
  blur: num.min(0).max(400).default(0).describe('softens the whole layer, in stage pixels'),
  crop: cropSchema.nullable().default(null).describe('parts of its own size cut off each side, 0 to 1'),
  grade: gradeSchema.nullable().default(null).describe('color correction'),
  key: keySchema.nullable().default(null).describe('makes one color see-through, for a green screen'),
  is3D: z.boolean().default(false).describe('lets it tilt and sit nearer or farther with rotateX, rotateY and z, and follow the camera\'s orbit and tilt'),
  z: num.min(-20000).max(20000).default(0).describe('stage pixels toward the viewer, with is3D'),
  rotateX: num.default(0).describe('degrees, with is3D'), rotateY: num.default(0).describe('degrees, with is3D'),
  pin: pinSchema.nullable().default(null).describe('made by track_and_pin: follows something moving in a video'),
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
  role: z.enum(['', 'heading', 'body', 'callout', 'label']).default('').describe('takes its font, colors and box from the project\'s style, over its own'),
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
  ramp: z.array(z.strictObject({ at: pos.describe('seconds after the layer starts'), speed: num.min(0.1).max(10) })).max(60).default([]).describe('speed changes, eased from one point to the next. Replaces speed'),
  freeze: num.min(0).nullable().default(null).describe('holds the picture at this second of the file'),
  focusX: num.min(0).max(1).default(0.5).describe('with cover: which part stays in view, 0 left to 1 right'), focusY: num.min(0).max(1).default(0.5),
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

export const CAPTION_LOOKS = ['plain', 'color', 'pop', 'box', 'spring', 'shake'] as const
const captions = z.strictObject({
  ...base, type: z.literal('captions'),
  space: z.enum(['world', 'screen']).default('screen').describe('screen layers ignore the camera'),
  words: z.array(z.strictObject({ text: z.string().min(1).max(200), start: pos, end: pos })).max(30000).default([]).describe('made by add_captions. Times are seconds from the start of the layer\'s own content'),
  heard: z.string().max(200000).default('').describe('leave alone. Notes which speech the words came from'),
  look: z.enum(CAPTION_LOOKS).default('color').describe('how the word being said stands out: not at all, in activeColor, in activeColor and a little larger, on an activeColor box, springing in, or shaking'),
  emphasis: z.array(z.string().max(60)).max(200).default([]).describe('words always shown larger and in activeColor'),
  styled: z.boolean().default(false).describe('takes its look from the project\'s style, over its own'),
  font: z.enum(FONTS).default('sans'), size: num.min(8).max(600).default(67), weight: z.union([z.literal(400), z.literal(600), z.literal(800)]).default(800),
  color: color.default('#ffffff'), activeColor: color.default('#ffd24a'),
  outline: num.min(0).max(60).default(8).describe('black edge around the letters'), background: color.default('transparent').describe('box behind each caption'),
  uppercase: z.boolean().default(false), perCaption: z.number().int().min(1).max(120).default(32).describe('most letters shown at once'), maxWidth: num.min(50).max(20000).default(1570),
})
const adjust = z.strictObject({
  ...base, type: z.literal('adjust'), ...size(1920, 1080),
  space: z.enum(['world', 'screen']).default('screen').describe('screen layers ignore the camera'),
  shape: z.enum(['rect', 'ellipse']).default('rect'), radius: num.min(0).max(1000).default(0), feather: num.min(0).max(1000).default(0).describe('soft edge in stage pixels'),
  pixelate: num.min(0).max(400).default(0).describe('size of the blocks in stage pixels; hides what is under it'),
}).describe('changes everything below it, inside its own box: blur, pixelate and grade')

export const SLOTS = ['hair', 'head_top', 'face_eyes', 'face_mouth', 'neck', 'torso_front', 'back', 'hand_L', 'hand_R'] as const
export const POSES = ['stand', 'wave', 'think', 'shocked', 'shrug', 'typing', 'point_right', 'point_left', 'arms_crossed', 'cheer', 'hands_on_hips', 'facepalm', 'sit', 'walk', 'run'] as const
export const FACES = ['neutral', 'happy', 'angry', 'skeptical', 'wide', 'sad', 'sleepy'] as const
export const MOUTHS = ['closed', 'A', 'E', 'O', 'M'] as const
const wearSchema = z.strictObject({
  item: z.string().max(60).default('').describe('id from list_characters'), assetId: z.string().default('').describe('an image of the project worn instead of an item'),
  color: color.default('$primary'), color2: color.default('$accent'),
  x: num.default(0), y: num.default(0), scale: num.min(0.01).max(20).default(1), rotation: num.default(0),
})
const part = num.min(0.3).max(3).default(1)
export const castSchema = z.strictObject({
  name: z.string().max(80).default('Host'), rig: z.enum(['person', 'bean']).default('person').describe('bean has a round body and floating hands'),
  skin: color.default('#e8b48c'), top: color.default('$primary'), bottom: color.default('#2f3a55'), shoes: color.default('#1c2130'), outline: color.default('#1a1e2b'),
  line: num.min(0).max(30).default(7).describe('outline width'),
  eyes: z.enum(['round', 'dot']).default('round'), hands: z.enum(['open', 'point', 'fist', 'hold']).default('open'),
  head: part, body: part, arms: part, legs: part, width: part,
  wear: z.partialRecord(z.enum(SLOTS), wearSchema).default({}),
})
const spot = z.strictObject({ x: num, y: num }).describe('stage position')
const character = z.strictObject({
  ...base, type: z.literal('character'), y: num.default(620),
  cast: castSchema.default(castSchema.parse({})), from: z.string().default('').describe('id of the saved character it came from'),
  flip: z.boolean().default(false).describe('faces the other way'),
  poses: z.array(z.strictObject({
    at: pos.describe('seconds after the layer starts'), duration: pos.default(0.45), ease: ease.default('spring'),
    pose: z.enum(POSES).optional(), face: z.enum(FACES).optional(), hands: z.enum(['open', 'point', 'fist', 'hold']).optional(),
    look: spot.nullable().optional().describe('where the eyes go; null looks ahead'),
    handL: spot.nullable().optional().describe('where that hand reaches; the elbow follows. null lets go'), handR: spot.nullable().optional(),
  })).max(500).default([]).describe('each one changes only what it names and holds the rest'),
  idle: z.boolean().default(true).describe('breathing'), blink: z.boolean().default(true),
  voice: z.strictObject({ clip: z.string(), cues: z.array(z.tuple([num, z.enum(MOUTHS)])).max(30000) }).nullable().default(null).describe('made by bind_character_lipsync: the audio clip its mouth follows'),
})

const place3 = { x: num.optional(), y: num.optional(), z: num.optional() }
const stage = z.strictObject({
  ...base, type: z.literal('stage'), ...size(1920, 1080),
  space: z.enum(['world', 'screen']).default('screen').describe('screen layers ignore the camera'),
  shading: z.enum(['real', 'toon', 'retro', 'style']).default('real').describe('style takes it from the project\'s style'), light: z.enum(['studio', 'sunset', 'night', 'neon', 'flat']).default('studio'),
  background: color.default('transparent'), floor: z.boolean().default(true).describe('catches shadows'),
  orbit: num.default(25).describe('degrees around'), tilt: num.min(-89).max(89).default(12).describe('degrees above'), distance: num.min(0.1).max(500).default(8),
  lookX: num.default(0), lookY: num.default(1), lookZ: num.default(0), fov: num.min(5).max(120).default(40),
  shared: z.boolean().default(false).describe('also turns with the orbit and tilt of the main camera'),
  items: z.array(z.strictObject({
    id, kind: z.enum(['model', 'box', 'sphere', 'cylinder', 'cone', 'torus', 'plane', 'layer']),
    assetId: z.string().default('').describe('model: an imported .glb. box and plane: an image on its surface'), layer: z.string().default('').describe('kind layer: the 2D layer shown here instead of in the flat picture'),
    billboard: z.boolean().default(false).describe('always faces the camera'), color: color.default('#7aa2ff'), metal: num.min(0).max(1).default(0), rough: num.min(0).max(1).default(0.5), glow: num.min(0).max(5).default(0),
    x: num.default(0), y: num.default(0).describe('height above the floor of its lowest point'), z: num.default(0), rx: num.default(0), ry: num.default(0), rz: num.default(0),
    size: num.min(0.01).max(1000).default(1.5).describe('height. Models and layers keep their shape'), width: num.min(0).max(1000).default(0).describe('0 is the same as size'),
    spin: num.default(0).describe('degrees per second'), float: num.min(0).max(5).default(0).describe('gentle bobbing'), clip: z.string().max(120).default('').describe('animation in the model to play; empty plays the first, "none" plays nothing'),
    moves: z.array(z.strictObject({ at: pos, duration: pos.default(0.8), ease: ease.default('inOut'), ...place3, rx: num.optional(), ry: num.optional(), rz: num.optional(), size: num.min(0.01).optional() })).max(200).default([]),
  })).max(60).default([]),
  moves: z.array(z.strictObject({ at: pos, duration: pos.default(1.5), ease: ease.default('inOut'), orbit: num.optional(), tilt: num.min(-89).max(89).optional(), distance: num.min(0.1).max(500).optional(), lookX: num.optional(), lookY: num.optional(), lookZ: num.optional(), fov: num.min(5).max(120).optional() })).max(200).default([]).describe('camera moves, each changing only what it names'),
}).describe('a 3D scene. Distances are about meters, y is up, and the floor is at 0')
export const layerSchemas = { adjust, character, stage, text, image, video, terminal, browser, chat, code, notification, shape, cursor, captions }
export const layerSchema = z.discriminatedUnion('type', [text, image, video, terminal, browser, chat, code, notification, shape, cursor, captions, adjust, character, stage])

export const cameraMoveSchema = z.strictObject({
  id,
  at: pos.describe('timeline seconds when the move begins'),
  duration: pos.default(0.9),
  x: num.default(960).describe('stage point to centre on'),
  y: num.default(540),
  zoom: num.min(0.1).max(20).default(1),
  shake: num.min(0).max(5).default(0).describe('shake that fades out over the move'),
  orbit: num.min(-85).max(85).default(0).describe('degrees around what it looks at. Only layers with is3D show it'), tilt: num.min(-85).max(85).default(0), roll: num.min(-180).max(180).default(0).describe('degrees; turns everything in front of the wallpaper'),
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
  low: num.min(-24).max(24).default(0).describe('bass, in decibels'), mid: num.min(-24).max(24).default(0), high: num.min(-24).max(24).default(0),
  clean: num.min(0).max(1).default(0).describe('removes steady background noise'),
})
export const markerSchema = z.strictObject({ id, at: pos, name: z.string().max(120).default('Marker') })
export const assetSchema = z.strictObject({
  id, name: z.string(), kind: z.enum(['image', 'audio', 'video', 'model', 'lut']), file: z.string(),
  width: num.optional(), height: num.optional(), duration: num.optional(),
  hasAudio: z.boolean().optional(),
  /** Seconds of the file at which there is a beat, once someone has asked for them. */
  beats: z.array(num).max(20000).optional(),
  /** The sound in the library this is a copy of. */
  library: z.string().optional(),
  /** The untouched footage behind a smaller editing copy. Exports read this one whenever the extra detail would show. */
  original: z.strictObject({ file: z.string(), width: num, height: num, hdr: z.boolean().default(false) }).optional(),
})

const hex = z.string().regex(/^#[0-9a-f]{6}$/i), plainFont = z.enum(['sans', 'mono', 'serif', 'poster'])
export const tokensSchema = z.strictObject({
  colors: z.strictObject({ primary: hex, accent: hex, bg: hex, text: hex }),
  headingFont: plainFont.default('sans'), bodyFont: plainFont.default('sans'), monoFont: plainFont.default('mono'),
  captions: z.strictObject({ look: z.enum(CAPTION_LOOKS).default('pop'), font: plainFont.default('sans'), size: num.min(8).max(600).default(67), color: color.default('#ffffff'), activeColor: color.default('$accent'), outline: num.min(0).max(60).default(8), background: color.default('transparent'), uppercase: z.boolean().default(false), perCaption: z.number().int().min(1).max(120).default(32), tallSize: num.min(8).max(600).default(92).describe('size in tall videos'), tallPerCaption: z.number().int().min(1).max(120).default(16) }),
  callout: z.strictObject({ color: color.default('#ffffff'), background: color.default('$accent'), radius: num.min(0).max(500).default(18), padding: num.min(0).max(500).default(26) }),
  motion: z.strictObject({ transition: z.enum(MOTIONS).exclude(['style']).default('pop'), stiffness: num.min(10).max(1000).default(180), damping: num.min(1).max(100).default(14), maxZoom: num.min(0).max(20).default(0).describe('the camera never goes closer; 0 is no limit') }),
  look: gradeSchema.nullable().default(null), shading: z.enum(['real', 'toon', 'retro']).default('real'),
})
export const styleSchema = z.strictObject({ id: z.string().max(80), name: z.string().max(80), tokens: tokensSchema })

const evenDim = z.number().int().min(16).max(7680).refine(n => n % 2 === 0, 'must be an even number')
export const settingsSchema = z.strictObject({
  name: z.string().min(1).max(120).default('Untitled'),
  width: evenDim.default(1920),
  height: evenDim.default(1080),
  quality: evenDim.max(4320).default(1080).describe('pixels on the short side of the finished video: 1080, 1440 for 2K, 2160 for 4K. Everything is redrawn sharp at that size, so layouts never change'),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]).default(60),
  duration: num.min(0.1).max(7200).default(30),
  seed: z.number().int().default(1),
  style: styleSchema.nullable().default(null).describe('set by apply_style'),
  look: gradeSchema.nullable().default(null).describe('color correction of the whole picture'),
  loudness: num.min(-40).max(0).default(-14).describe('how loud exports are, in LUFS: -14 suits YouTube and Shorts. 0 leaves the sound as mixed'),
  handheld: num.min(0).max(5).default(0).describe('constant small camera movement, as if filmed by hand'),
  fov: num.min(5).max(120).default(35).describe('how strong perspective is for layers with is3D'),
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
export const FORMAT = 6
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
export type Grade = z.infer<typeof gradeSchema>
export type Tokens = z.infer<typeof tokensSchema>
export type Style = z.infer<typeof styleSchema>
export type Cast = z.infer<typeof castSchema>
export type Slot = (typeof SLOTS)[number]
export type Wear = z.infer<typeof wearSchema>
export type Mouth = (typeof MOUTHS)[number]
export type Item3 = LayerOf<'stage'>['items'][number]
