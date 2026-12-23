/** Clothes, hair and props for characters, drawn as SVG paths. "1" and "2" are the wearer's two colors for the item, "-" is the outline. */
import type { Slot } from './schema.ts'

/** `back` goes behind the body part it belongs to. `line` false leaves the outline off. */
type Shape = { d: string; fill?: string; stroke?: string; width?: number; back?: boolean; line?: boolean }
export type Item = { id: string; slot: Slot; name: string; shapes: Shape[]; /** Swings a little behind the body. */ loose?: number }

/** The head is a circle of 95 around 0,0. Hats sit with their edge near y -45. */
const HEAD: Item[] = [
  { id: 'hair_short', slot: 'hair', name: 'Short hair', shapes: [{ d: 'M-98 6C-112 -70 -62 -118 4 -116C74 -116 112 -66 98 8C92 -14 86 -30 72 -42C40 -30 -10 -32 -38 -56C-50 -34 -76 -28 -86 -14Z', fill: '1' }] },
  { id: 'hair_side', slot: 'hair', name: 'Side part', shapes: [{ d: 'M-97 0C-108 -76 -52 -122 14 -118C78 -112 108 -62 97 0C90 -22 82 -36 66 -46C24 -20 -36 -26 -70 -62C-72 -36 -86 -22 -97 0Z', fill: '1' }, { d: 'M-58 -88C-20 -58 30 -52 72 -62', stroke: '2', width: 6 }] },
  { id: 'hair_long', slot: 'hair', name: 'Long hair', loose: 0.5, shapes: [{ d: 'M-104 -10C-116 -84 -60 -124 0 -122C60 -124 116 -84 104 -10C112 50 118 100 104 142C70 158 -70 158 -104 142C-118 100 -112 50 -104 -10Z', fill: '1', back: true }, { d: 'M-97 20C-108 -72 -58 -118 0 -116C58 -118 108 -72 97 20C88 -20 66 -48 4 -64C-46 -50 -86 -22 -97 20Z', fill: '1' }] },
  { id: 'hair_bun', slot: 'hair', name: 'Bun', loose: 0.2, shapes: [{ d: 'M-38 -130A38 36 0 1 1 38 -130A38 36 0 1 1 -38 -130Z', fill: '1', back: true }, { d: 'M-97 4C-108 -74 -58 -118 0 -116C58 -118 108 -74 97 4C80 -44 44 -62 0 -62C-44 -62 -80 -44 -97 4Z', fill: '1' }] },
  { id: 'hair_curly', slot: 'hair', name: 'Curly hair', shapes: [{ d: 'M-90 12C-126 0 -122 -44 -96 -52C-104 -90 -66 -112 -42 -98C-26 -130 26 -130 42 -98C68 -112 104 -88 96 -52C122 -44 126 0 90 12C88 -16 78 -32 58 -40C44 -24 18 -26 6 -42C-8 -24 -36 -24 -46 -42C-68 -34 -86 -16 -90 12Z', fill: '1' }] },
  { id: 'hair_spiky', slot: 'hair', name: 'Spiky hair', loose: 0.15, shapes: [{ d: 'M-98 4L-118 -46L-92 -52L-96 -104L-54 -90L-38 -142L0 -104L40 -144L54 -90L98 -102L92 -52L118 -44L98 4L74 -40L40 -26L14 -50L-20 -28L-46 -50L-74 -28Z', fill: '1' }] },
  { id: 'hair_ponytail', slot: 'hair', name: 'Ponytail', loose: 1, shapes: [{ d: 'M54 -84C120 -104 158 -40 138 44C130 78 108 82 104 54C104 6 84 -20 50 -40Z', fill: '1', back: true }, { d: 'M-97 4C-108 -74 -58 -118 0 -116C58 -118 108 -74 97 4C80 -40 30 -60 -20 -70C-46 -50 -84 -40 -97 4Z', fill: '1' }] },

  { id: 'cap', slot: 'head_top', name: 'Cap', shapes: [{ d: 'M-96 -36C-104 -96 -52 -130 0 -130C52 -130 104 -96 96 -36C60 -50 -60 -50 -96 -36Z', fill: '1' }, { d: 'M8 -47C62 -52 142 -46 158 -22C120 -30 60 -30 6 -28Z', fill: '2' }, { d: 'M-9 -130A9 6 0 1 1 9 -130A9 6 0 1 1 -9 -130Z', fill: '2' }] },
  { id: 'beanie', slot: 'head_top', name: 'Beanie', loose: 0.15, shapes: [{ d: 'M-94 -40C-100 -112 -46 -142 0 -142C46 -142 100 -112 94 -40Z', fill: '1' }, { d: 'M-102 -58C-60 -74 60 -74 102 -58L102 -28C60 -44 -60 -44 -102 -28Z', fill: '2' }, { d: 'M-22 -152A22 20 0 1 1 22 -152A22 20 0 1 1 -22 -152Z', fill: '2' }] },
  { id: 'top_hat', slot: 'head_top', name: 'Top hat', loose: 0.2, shapes: [{ d: 'M-66 -62L-74 -206C-30 -216 30 -216 74 -206L66 -62Z', fill: '1' }, { d: 'M-68 -92L68 -92L66 -62L-66 -62Z', fill: '2' }, { d: 'M-120 -60C-60 -78 60 -78 120 -60C100 -36 -100 -36 -120 -60Z', fill: '1' }] },
  { id: 'fedora', slot: 'head_top', name: 'Detective hat', loose: 0.12, shapes: [{ d: 'M-76 -58C-86 -120 -58 -150 -22 -144C-8 -132 8 -132 22 -144C58 -150 86 -120 76 -58Z', fill: '1' }, { d: 'M-79 -84C-30 -96 30 -96 79 -84L76 -58C30 -70 -30 -70 -76 -58Z', fill: '2' }, { d: 'M-138 -50C-80 -80 80 -80 138 -50C90 -34 -90 -34 -138 -50Z', fill: '1' }] },
  { id: 'crown', slot: 'head_top', name: 'Crown', loose: 0.15, shapes: [{ d: 'M-74 -66L-90 -150L-44 -112L0 -164L44 -112L90 -150L74 -66C30 -78 -30 -78 -74 -66Z', fill: '1' }, { d: 'M-11 -98A11 11 0 1 1 11 -98A11 11 0 1 1 -11 -98Z', fill: '2' }] },
  { id: 'party_hat', slot: 'head_top', name: 'Party hat', loose: 0.3, shapes: [{ d: 'M-50 -76L4 -206L54 -76C20 -88 -20 -88 -50 -76Z', fill: '1' }, { d: 'M-36 -110L37 -122M-20 -148L22 -156', stroke: '2', width: 11 }, { d: 'M-14 -206A17 17 0 1 1 20 -206A17 17 0 1 1 -14 -206Z', fill: '2' }] },
  { id: 'hard_hat', slot: 'head_top', name: 'Hard hat', shapes: [{ d: 'M-98 -44C-100 -110 -52 -138 0 -138C52 -138 100 -110 98 -44Z', fill: '1' }, { d: 'M-18 -136C-22 -108 -22 -74 -18 -46L18 -46C22 -74 22 -108 18 -136Z', fill: '2' }, { d: 'M-120 -40C-60 -58 60 -58 120 -40C100 -26 -100 -26 -120 -40Z', fill: '1' }] },
  { id: 'headphones', slot: 'head_top', name: 'Headphones', shapes: [{ d: 'M-100 0C-112 -150 112 -150 100 0', stroke: '1', width: 18 }, { d: 'M-122 -24C-126 24 -112 38 -92 32L-88 -26C-100 -34 -116 -34 -122 -24Z', fill: '2' }, { d: 'M122 -24C126 24 112 38 92 32L88 -26C100 -34 116 -34 122 -24Z', fill: '2' }] },

  { id: 'glasses', slot: 'face_eyes', name: 'Glasses', shapes: [{ d: 'M-66 -8A30 28 0 1 1 -6 -8A30 28 0 1 1 -66 -8ZM6 -8A30 28 0 1 1 66 -8A30 28 0 1 1 6 -8Z', stroke: '1', width: 9, fill: '#ffffff22', line: false }, { d: 'M-6 -10C-3 -14 3 -14 6 -10M-66 -10L-92 -16M66 -10L92 -16', stroke: '1', width: 8 }] },
  { id: 'sunglasses', slot: 'face_eyes', name: 'Sunglasses', shapes: [{ d: 'M-72 -30L-4 -30C-4 8 -16 20 -36 20C-58 20 -70 6 -72 -30ZM72 -30L4 -30C4 8 16 20 36 20C58 20 70 6 72 -30Z', fill: '1' }, { d: 'M-72 -26L-94 -20M72 -26L94 -20M-4 -26L4 -26', stroke: '1', width: 9 }, { d: 'M-58 -18L-44 -18M18 -18L32 -18', stroke: '#ffffff99', width: 6 }] },
  { id: 'monocle', slot: 'face_eyes', name: 'Monocle', loose: 0.1, shapes: [{ d: 'M8 -6A30 30 0 1 1 68 -6A30 30 0 1 1 8 -6Z', stroke: '1', width: 9, fill: '#ffffff22', line: false }, { d: 'M66 6C80 40 74 70 60 96', stroke: '2', width: 4 }] },
  { id: 'beard', slot: 'face_mouth', name: 'Beard', shapes: [{ d: 'M-92 6C-90 82 -48 124 0 124C48 124 90 82 92 6C76 28 56 26 40 20C20 14 -20 14 -40 20C-56 26 -76 28 -92 6ZM-30 40C-14 32 14 32 30 40C24 62 -24 62 -30 40Z', fill: '1' }] },
  { id: 'mustache', slot: 'face_mouth', name: 'Mustache', shapes: [{ d: 'M0 22C-16 10 -44 14 -62 34C-46 40 -14 44 0 32C14 44 46 40 62 34C44 14 16 10 0 22Z', fill: '1' }] },
  { id: 'mask', slot: 'face_mouth', name: 'Face mask', shapes: [{ d: 'M-64 12C-30 2 30 2 64 12C62 60 32 84 0 84C-32 84 -62 60 -64 12Z', fill: '1' }, { d: 'M-64 16L-92 0M64 16L92 0', stroke: '2', width: 6 }] },
]
/** The chest runs from y 0 at the shoulders to 170 at the hips and is about 120 wide. */
const BODY: Item[] = [
  { id: 'tie', slot: 'neck', name: 'Tie', loose: 0.5, shapes: [{ d: 'M-13 -4L13 -4L9 18L20 92L0 112L-20 92L-9 18Z', fill: '1' }, { d: 'M-15 46L13 32M-18 74L17 56', stroke: '2', width: 7 }] },
  { id: 'bow_tie', slot: 'neck', name: 'Bow tie', shapes: [{ d: 'M0 6L-38 -14L-38 28ZM0 6L38 -14L38 28Z', fill: '1' }, { d: 'M-9 -4L9 -4L9 17L-9 17Z', fill: '2' }] },
  { id: 'scarf', slot: 'neck', name: 'Scarf', loose: 0.6, shapes: [{ d: 'M14 8L46 6L56 104L24 108Z', fill: '2' }, { d: 'M-54 -20C-20 2 20 2 54 -20L58 10C20 32 -20 32 -58 10Z', fill: '1' }] },
  { id: 'jacket', slot: 'torso_front', name: 'Jacket', shapes: [{ d: 'M-64 6C-50 -4 -34 -8 -20 -8L-8 176L-62 176C-68 120 -70 60 -64 6ZM64 6C50 -4 34 -8 20 -8L8 176L62 176C68 120 70 60 64 6Z', fill: '1' }, { d: 'M-20 -8L-40 40L-10 78M20 -8L40 40L10 78', stroke: '2', width: 7 }] },
  { id: 'hoodie', slot: 'torso_front', name: 'Hoodie', shapes: [{ d: 'M-60 -6C-34 18 34 18 60 -6C52 -30 -52 -30 -60 -6Z', fill: '1' }, { d: 'M-38 104L38 104L50 150L-50 150Z', fill: '1' }, { d: 'M-16 14L-18 54M16 14L18 54', stroke: '2', width: 6 }] },
  { id: 'stripes', slot: 'torso_front', name: 'Stripes', shapes: [{ d: 'M-63 34L63 34L63 58L-63 58ZM-63 86L63 86L62 110L-62 110ZM-62 138L62 138L62 160L-62 160Z', fill: '1', line: false }] },
  { id: 'apron', slot: 'torso_front', name: 'Apron', shapes: [{ d: 'M-34 24L34 24L42 70L60 78L54 182L-54 182L-60 78L-42 70Z', fill: '1' }, { d: 'M-34 26L-24 -8M34 26L24 -8', stroke: '1', width: 8 }, { d: 'M-26 110L26 110L22 146L-22 146Z', fill: '2' }] },
  { id: 'cape', slot: 'back', name: 'Cape', loose: 1.2, shapes: [{ d: 'M-56 -6C-20 6 20 6 56 -6C92 90 118 220 126 300C60 326 -60 326 -126 300C-118 220 -92 90 -56 -6Z', fill: '1', back: true }] },
  { id: 'backpack', slot: 'back', name: 'Backpack', loose: 0.2, shapes: [{ d: 'M-86 20C-86 -8 86 -8 86 20L92 146C92 166 -92 166 -92 146Z', fill: '1', back: true }, { d: 'M-44 -2L-40 92M44 -2L40 92', stroke: '2', width: 13 }] },
]
/** Held things have the hand at 0,0. */
const HANDS: Omit<Item, 'slot'>[] = [
  { id: 'phone', name: 'Phone', shapes: [{ d: 'M-22 -58C-22 -64 22 -64 22 -58L22 18C22 24 -22 24 -22 18Z', fill: '1' }, { d: 'M-15 -52L15 -52L15 8L-15 8Z', fill: '2', line: false }] },
  { id: 'mug', name: 'Mug', shapes: [{ d: 'M24 -30C52 -34 52 6 22 4', stroke: '1', width: 10 }, { d: 'M-28 -42L28 -42L24 20L-24 20Z', fill: '1' }, { d: 'M-27 -24L27 -24L26 -8L-26 -8Z', fill: '2', line: false }] },
  { id: 'microphone', name: 'Microphone', shapes: [{ d: 'M-9 -34L9 -34L6 44L-6 44Z', fill: '1' }, { d: 'M-21 -54A21 22 0 1 1 21 -54A21 22 0 1 1 -21 -54Z', fill: '2' }] },
  { id: 'magnifier', name: 'Magnifying glass', shapes: [{ d: 'M-6 -8L6 -8L6 40L-6 40Z', fill: '1' }, { d: 'M-34 -44A34 34 0 1 1 34 -44A34 34 0 1 1 -34 -44Z', fill: '#bfe4ff66', stroke: '1', width: 10, line: false }] },
  { id: 'sword', name: 'Sword', shapes: [{ d: 'M-10 -26L-10 -168L0 -190L10 -168L10 -26Z', fill: '#dfe6f2' }, { d: 'M-32 -28L32 -28L32 -14L-32 -14Z', fill: '1' }, { d: 'M-7 -14L7 -14L7 30L-7 30Z', fill: '2' }] },
  { id: 'sign', name: 'Sign', shapes: [{ d: 'M-6 -70L6 -70L6 60L-6 60Z', fill: '2' }, { d: 'M-86 -176L86 -176L86 -66L-86 -66Z', fill: '1' }] },
  { id: 'book', name: 'Book', shapes: [{ d: 'M0 -44C-24 -58 -52 -54 -62 -46L-62 16C-50 8 -24 6 0 18C24 6 50 8 62 16L62 -46C52 -54 24 -58 0 -44Z', fill: '1' }, { d: 'M0 -44L0 18M-46 -34L-14 -30M-46 -18L-14 -14M46 -34L14 -30M46 -18L14 -14', stroke: '2', width: 5 }] },
]
export const WARDROBE: Item[] = [...HEAD, ...BODY, ...HANDS.flatMap(i => (['hand_L', 'hand_R'] as const).map(slot => ({ ...i, slot })))]
export const itemFor = (slot: Slot, id: string) => WARDROBE.find(i => i.slot === slot && i.id === id)
