import { z } from 'zod'
import { audioSchema, cameraMoveSchema, layerSchemas, markerSchema, settingsSchema } from './schema.ts'

type J = { type?: string; enum?: unknown[]; anyOf?: J[]; const?: unknown; items?: J; properties?: Record<string, J>; default?: unknown; description?: string }
function shape(j: J): string {
  if (j.enum) return j.enum.join('|')
  if (j.const !== undefined) return String(j.const)
  if (j.anyOf) return j.anyOf.map(shape).join('|')
  if (j.type === 'array') return `[${shape(j.items ?? {})}]`
  if (j.properties) return `{${Object.entries(j.properties).map(([k, v]) => field(k, v)).join(', ')}}`
  return j.type ?? 'any'
}
function field(k: string, v: J): string {
  const d = v.default !== undefined && typeof v.default !== 'object' && v.default !== '' ? `=${v.default}` : ''
  return `${k}:${shape(v)}${d}${v.description ? ` (${v.description})` : ''}`
}
const json = (s: z.ZodType) => z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as J

/** What Claude reads before editing. The field lists are generated from the schema, so they can't go out of date. */
export function guide(): string {
  const all = Object.entries(layerSchemas), text = json(layerSchemas.text).properties!, image = json(layerSchemas.image).properties!
  const shared = Object.keys(text).filter(k => k in image && k !== 'type' && k !== 'shadow' && k !== 'radius')
  return `CUELIGHT EDITING GUIDE
Videos look like a computer desktop performing: windows open, a mouse works them, the camera moves in.

BASICS
- Times are seconds. Positions are stage pixels from the top left; x/y is a layer's centre. The stage is normally 1920x1080.
- Later layers are drawn on top. Put the cursor layer last.
- "at" inside a layer counts from the layer's own start. Camera moves and markers use timeline time.
- An animation or camera move starts at "at", takes "duration", arrives at its value and holds it. To hold a zoom, just don't add another move.
- Lists (moves, lines, animations, messages, blocks, effects) are replaced whole by update_layer, so send the full list.

HOW TO MAKE IT LOOK GOOD
- Use one cursor layer spanning the scene. Let it drag windows, press buttons and close windows, with the camera following the thing that matters.
- Prefer "pop" to open windows and short moves of 0.4 to 0.9s. Overlap the action: start the camera move slightly before the thing it is moving to.
- Start something new about every 1.5 to 3 seconds. Leave text up long enough to read: roughly 0.3s per word plus 0.5s.
- Zooms of 1.3 to 2.2 feel natural. At zoom z the camera shows 1920/z by 1080/z pixels around its centre.
- Terminal commands take text length / typingSpeed + 0.2s. Extend the layer to fit.
- For captions use text layers with space "screen", so the camera doesn't move them.
- Make original pictures (charts, diagrams, icons, maps) with create_visual, then place them with an image layer. Build a chart from several visuals or shape layers if parts should move separately.
- After editing, call render_frames at the busiest moments, look at the result, and fix overlaps, clipped text and anything reported with pastEdgeBy that wasn't meant to run off screen.

SOUND
- By default, give scenes you build sound effects with create_sound_effects: a click for each press, a soft pop as a window opens, keys while text types, a chime for a message, a whoosh on a fast camera move. Not every movement needs one; leave some quiet.
- Work out times from the layers: a cursor click sounds at the layer's start + the move's "at" + its "duration". Entrances sound at the layer's start. Camera whooshes start with the move.
- Volumes: 0.3 to 0.6 for clicks and pops, 0.15 to 0.35 for whooshes, typing and backgrounds. Never louder than speech.
- remove_asset deletes a file and every clip using it. Only do that when the user asks.
- Sounds cost the user credits. Reuse an asset for repeats, and check the project's assets before making a new one.
- Music and voiceovers only when the user asks. Put music under speech at 0.12 to 0.2.

EDITS (send many in one edit_project call; if one fails, none are applied)
set_project{patch} add_layer{layer,index?} update_layer{id,patch} remove_layer{id} duplicate_layer{id,newId?,start?} split_layer{id,at} reorder_layer{id,index}
add_camera{move} update_camera{id,patch} remove_camera{id} add_audio{clip} update_audio{id,patch} remove_audio{id} split_audio{id,at} add_marker{marker} update_marker{id,patch} remove_marker{id} shift_time{from,by}
Example: {"op":"add_layer","layer":{"id":"term","type":"terminal","start":0.5,"duration":8,"enter":{"preset":"pop"},"lines":[{"kind":"command","text":"npm run build"},{"kind":"success","text":"Done in 1.2s","delay":0.6}]}}
Example: {"op":"add_layer","layer":{"id":"mouse","type":"cursor","duration":12,"x":1700,"y":950,"moves":[{"at":2,"action":"drag","target":"term","x":700,"y":520},{"at":6,"action":"close","target":"term"}]}}

EVERY LAYER
${shared.map(k => '- ' + field(k, text[k])).join('\n')}

${all.map(([name, s]) => `LAYER type "${name}"\n${Object.entries(json(s).properties!).filter(([k]) => !shared.includes(k) && k !== 'type').map(([k, v]) => '- ' + field(k, v)).join('\n')}`).join('\n\n')}

CAMERA MOVE\n- ${field('move', json(cameraMoveSchema))}
AUDIO CLIP\n- ${field('clip', json(audioSchema))}
MARKER\n- ${field('marker', json(markerSchema))}
PROJECT SETTINGS\n- ${field('patch', json(settingsSchema))}`
}
