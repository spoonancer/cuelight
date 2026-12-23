import { z } from 'zod'
import { partSchema, recipeSchema, RECIPES } from './synth.ts'
import { audioSchema, cameraMoveSchema, layerSchemas, markerSchema, settingsSchema, trackSchema } from './schema.ts'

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

/** How to write a recipe. Also given to whoever makes a sound from the Sound window. */
export const CODE_SOUNDS = `- A recipe is a list of parts played together or one after another. Each part is one tone or noise that rises over attack, stays for hold, then dies away by the end of seconds. All sounds come out equally strong, so set how loud they are with volume in "at".
- You can't hear the result, so start from a recipe below and change it with care: pitch and cutoff lower for bigger and duller things, higher for smaller and brighter ones; seconds shorter for drier ones; layer a noise click with a short tone for anything pressed. Match its length to the action: a typing part has every = 1 / letters per second and repeat = letters.
- A tune is one part per note: freq = 440 * 2^((note - 69) / 12), at = beat * 60 / tempo. Set kind to music.
- Backgrounds: loop:true, 4 seconds or more, attack 0 and hold as long as seconds.
${Object.entries(RECIPES).map(([name, r]) => `- ${name}: ${JSON.stringify(r)}`).join('\n')}
- ${field('part', json(partSchema))}
- ${field('room', json(recipeSchema).properties!.room)}`

/** What Claude reads before editing. The field lists are generated from the schema, so they can't go out of date. */
export function guide(): string {
  const all = Object.entries(layerSchemas), text = json(layerSchemas.text).properties!, image = json(layerSchemas.image).properties!
  const shared = Object.keys(text).filter(k => k in image && k !== 'type' && k !== 'shadow' && k !== 'radius')
  return `CUELIGHT EDITING GUIDE
Videos look like a computer desktop performing: windows open, a mouse works them, the camera moves in.

BASICS
- Times are seconds. Positions are stage pixels from the top left; x/y is a layer's centre, and leaving them out puts it in the middle. The stage is normally 1920x1080, but read settings.width and height: phone (1080x1920), square (1080x1080) and wide (2560x1080) videos are common.
- Later layers are drawn on top. Put the cursor layer last. add_layer takes an index, and reorder_layer changes the order (0 is the back).
- Tracks: every layer and sound is on a track, listed in get_project with picture tracks from the back to the front. You rarely need to think about them: leave track out and a free one is found. Two clips on one track never overlap; one that would is given another track. Put related clips on one track by giving them the same track id. update_track{muted, hidden, locked, name} affects everything on it. Never unlock a track the user locked unless they ask.
- "at" inside a layer counts from the layer's own start. If it has a trim, which splitting and left-edge trims set, the timeline time is start - trim + at. Camera moves, sounds and markers use timeline time.
- An animation or camera move starts at "at", takes "duration", arrives at its value and holds it. To hold a zoom, just don't add another move.
- Lists (moves, lines, animations, messages, blocks, effects) are replaced whole by update_layer, so send the full list. background and desktop in set_project are merged, so send only what changes.
- Give layers a short name. It is what the user sees on the timeline. hidden:true takes a layer out of the picture and the sound without deleting it.

HOW TO MAKE IT LOOK GOOD
- Use one cursor layer spanning the scene. Let it drag windows, press buttons and close windows, with the camera following the thing that matters.
- Prefer "pop" to open windows and short moves of 0.4 to 0.9s. Overlap the action: start the camera move slightly before the thing it is moving to.
- Start something new about every 1.5 to 3 seconds. Leave text up long enough to read: roughly 0.3s per word plus 0.5s.
- For captions of what is said, call add_captions. For a few words of your own, use text layers with space "screen", so the camera doesn't move them.
- Make original pictures (charts, diagrams, icons, maps) with create_visual, then place them with an image layer. Build a chart from several visuals or shape layers if parts should move separately.
- After editing, call render_frames at the busiest moments, look at the result, and fix overlaps, clipped text and anything reported with pastEdgeBy that wasn't meant to run off screen.

MOTION
- enter and exit (every layer but the cursor): fade; pop (grows with a small bounce); rise (floats up); drop (comes down); slide-left (in from the right edge, out to the left); slide-right (the reverse); zoom (settles from oversized, leaves growing); whip (very fast, leaning, in from the right); spin (small turn while growing); glitch (torn and flickering); unfold (opens from a thin line). 0.3 to 0.6s suits most. exit plays in the last "duration" seconds of the layer.
- animations change one property to a value: x, y, scale, rotation and opacity on any layer, w and h on anything with a size, scroll on browser and code. Use two for a diagonal move. Text size can't be animated, so animate scale. duration 0 jumps.
- ease: inOut for most moves, out for things arriving, in for things leaving, linear for steady scrolls and spins, spring and back to go slightly past and settle.
- effects draw attention where they happen: pulse (one gentle swell), bounce, wiggle, shake (an impact or error), glitch, flash (a white blink). strength 1 is normal, up to 5.
- Many short linear animations or moves one after another are a performance the user recorded by hand. Leave them alone unless asked; to redo one, replace the whole run of that property.

CAMERA
- x/y is the stage point in the middle of the view, and at zoom z it shows width/z by height/z pixels around it. 1.3 to 2.2 feels natural, 1 at the centre is the whole desktop. To frame a window: zoom = min(width * 0.88 / w, height * 0.86 / h), at its centre. Keep x between width/2/z and width - width/2/z, and y likewise, so the view stays on the stage.
- duration 0 is a cut, 0.5 fast, 0.9 normal, 1.8 slow. shake 0.5 to 2 rattles the view and dies away during the move; to shake without moving, repeat the current x, y and zoom.
- The wallpaper drifts only a little, which gives depth. space "screen" layers don't move at all.

LAYERS
- text: font sans, mono, serif (elegant) or poster (tall, bold headlines). reveal: type (with a caret, 18 characters a second), words (5 a second), letters (24), lines (2). background, padding and radius make a label or button.
- terminal: a command takes delay + text length / typingSpeed + 0.2s, other lines appear after their delay. It scrolls by itself. Extend the layer to fit.
- browser: a page of blocks from top to bottom: heading, text, image, button, divider, space. Animate scroll to move down the page. typeUrl types the address first, and the page appears after 0.85s + address length / 20.
- chat: each message waits delay, then shows typing dots for typing seconds, then appears. It scrolls by itself.
- code: typingSpeed types it out, highlight keeps chosen line numbers bright, diff colours lines starting with + or -, scroll moves it. Language colours are automatic.
- captions: one layer for the whole video, made by add_captions from what is said and timed to each word. look is how the word being said stands out: plain, color, pop or box. perCaption is the most letters at once. Never write words yourself: change what one caption says with caption_text{id, at, text}, where at is a moment it is showing. shift_time and cutting keep them in time. Reading the layer by its id lists every caption.
- notification: grows to fit its body. Put it near the top right, with slide-left in and slide-right out.
- shape: rect, ellipse, line, arrow. w is the length of a line or arrow and rotation aims it. draw is how long it takes to draw itself. An unfilled rect or ellipse circles something; an arrow points at it.
- image: contain shows all of it, cover fills the box. Works with imported files, create_visual and create_image.
- video: look window (title bar), plain, or webcam (REC badge and timer). In window the title bar takes 48 pixels, so h = w * video height / video width + 48. trim skips the beginning, in timeline seconds (file seconds / speed). speed 0.1 to 10. Its sound plays at volume; 0 is silent. A layer longer than its video holds the last frame.
- cursor: move glides, click presses with a ring, drag carries the target window by its title bar until its centre is at x/y, close presses its close button and the window leaves then. click with a target goes to the window's centre, so to press something inside it, give x/y and no target. x/y are where the pointer tip lands. Leave about 0.6s before a drag for the mouse to get there. After a drag the window's own x/y in the project stay the same, but it is drawn where it was dropped. style hand suits links.
- A cursor with "over" came with a screen recording: its places belong to that video at that size, and it follows when the video moves. Change its moves in the same coordinates.
- Every text, terminal, browser, chat and code window has a dark or light theme or its own colours. Mix them on purpose, not by accident.

WHOLE PROJECT (set_project)
- background: 1 to 5 gradient colors with an angle, or assetId for a picture as wallpaper, and dim (0 to 1) to darken it so windows stand out.
- desktop: style mac or windows changes every window's buttons. bar shows the menu bar (top 38 pixels) or taskbar (bottom 60 pixels), with clock and, on mac, app.
- quality: how sharp the finished video is, as pixels on its short side. 1080 is normal, 1440 is 2K, 2160 is 4K. Everything is redrawn or read from the original footage at that size, so no layer needs changing. Never raise width and height to get 2K or 4K: that only makes everything on the stage smaller.
- width, height (the canvas you place things on, even numbers up to 7680), fps (24, 25, 30, 50, 60), duration, name, and seed, which varies the shakes and typing rhythm. Changing the shape doesn't move layers, so place them again.

TIMING AND CUTTING
- shift_time opens a gap (by above 0) or closes one (by below 0): everything starting at or after "from" moves, later mouse jobs in a spanning cursor layer too, and the project length changes. To cut a part out, split at both ends, remove the middle, then shift_time by minus its length.
- split_layer keeps the picture identical across the cut and leaves the entrance on the first half and the exit on the second. duplicate_layer copies everything, at a new start if given.
- Markers are called sections in the app. Add one at the start of each scene in longer videos; the user can snap to them.
- Layers can run past the project's end, but only what is inside duration is seen. edit_project tells you with runPastTheEnd.
- You and the user share one history. recentChanges in get_project shows who did what, and undo takes back the latest step, which may be theirs.

SPEECH AND THE LOCAL AI (free, on the user's computer, once they have downloaded the models in Settings > Local AI)
- get_transcript gives what is said with timeline times. To cut talking footage by its words, read it, split just outside the words to remove, remove the middle and close the gap with shift_time, working from the end to the start so earlier times stay right.
- add_captions makes the captions. Do the cutting first. Check names and unusual words afterwards, since they are often misheard.
- local_help does small text jobs with a much weaker model than you. Use it for long, dull text, and check what it returns.

SOUND
- By default, give scenes you build sound effects, from the library or made with create_code_sounds: a click for each press, a soft pop as a window opens, keys while text types, a chime for a message, a whoosh on a fast camera move. Not every movement needs one; leave some quiet.
- Work out times from the layers: a cursor click sounds at the layer's start - trim + the move's "at" + its "duration". Entrances sound at the layer's start. Camera whooshes start with the move.
- Footage of people talking: detach_audio puts a video's sound on its own track, linked to it. Moving or splitting either one takes the other along, but each is trimmed on its own. Let the next speaker's sound begin 0.3 to 0.8s before their picture (update_audio with an earlier start, a smaller offset and a longer duration, all by the same amount), or let sound run on over the next picture with a longer duration. Set link to "" to separate them for good.
- To cut something out and close the gap: remove the clips, then shift_time from their end by minus their length.
- Volumes: 0.3 to 0.6 for clicks and pops, 0.15 to 0.35 for whooshes, typing and backgrounds. Never louder than speech. fadeIn and fadeOut are seconds. Generate a background with loop:true, then repeat the asset end to end with add_audio.
- Free first: the project's assets, then sound_library, which holds every sound made in any project (use_saved_sounds places them), then create_code_sounds. create_sound_effects costs the user ElevenLabs credits, so keep it for realistic sounds code can't do. sound_info is free and lists voices, models and credits left.
- Saved is not the same as right. You can't hear a sound, so compare its description and length with what is on screen: the same source and material (a laptop click is not a heavy switch), size and force (a small pop-up is not a door slam), character and mood (cartoon or realistic, soft or harsh), and a length that ends with the action. If you would describe the moment in clearly different words, it doesn't fit.
- Nearly right is fixed for free: a shorter duration, an offset to skip a slow beginning, volume, or a fade. Small differences nobody would notice are not worth credits, and clicks, pops and typing should stay the same sound through a whole video.
- If it still doesn't fit, or the user says it sounds wrong, make a new one: a changed recipe with create_code_sounds, or create_sound_effects if it has to be realistic. Put right what the old one lacked, and give it a name that sets it apart. Exactly the same recipe or words return the saved one, so change them. Place it where the old one was, then take the old clips off the timeline with remove_audio. The new sound is saved to the library by itself, and the old one stays there for other videos. Don't make the same sound a third time unless the user asks.
- Music and voiceovers only when the user asks. The same goes for them: look for saved music that fits the mood, pace and length first. Set voice:true on every clip where someone speaks, and duck:14 on music: it then gets quieter by itself while they speak, and comes back after. The sound of video layers counts as speech too. Give music with duck a volume of 0.25 to 0.4. Without duck, keep it at 0.12 to 0.2 under speech. Generated voiceovers and music are already set this way.
- The user can make a sound without you: Effect or Music in the Media panel, then Made by, which offers ElevenLabs, Claude, ChatGPT and the local model. Only ElevenLabs costs credits.

MAKING SOUNDS WITH CODE (create_code_sounds)
${CODE_SOUNDS}

FILES
- assets in get_project lists every file with its id, size and length. The user adds more by dropping them in the window, with Import (from this computer or another project), Record screen or Record voice.
- remove_asset deletes a file and every clip using it. Only do that when the user asks.
- export_video makes MP4, or ProRes for editing apps. transparent (ProRes only) leaves out the wallpaper, for laying the video over something else. from and to export a part. quality (720, 1080, 1440, 2160) overrides the project's own.

WHAT THE USER CAN DO BY HAND (point them there when it is easier, or when only they can do it)
- The window is made of five panels: Media, Player, Properties, Timeline and Assistant. The user can drag a panel by its name to another edge, onto another panel to stack them as tabs, or resize it by its edge. The arrow button on a panel opens it in its own window, for example the player on a second screen, and closing that window puts it back. The ... button floats it over the others, fills the window with it or hides it. The layout button at the top has ready-made layouts, saves their own, shows hidden panels and resets everything. ⌘J (Ctrl J) shows or hides the assistant.
- Media panel: add any layer, a camera move or sound at the playhead; Captions, which listens to the video and adds them; Record screen (a window or the whole screen, with their voice and the computer's sound if wanted, and on a Mac a separate, smoothed mouse that can be edited); Create an image; Import files.
- On the picture: drag to move, drag the corner to resize, Shift to keep its shape or a straight line. With a camera move selected, drag its frame or click a window to zoom to it.
- Properties panel for a selected layer: Animate from the playhead (Move to, Grow, Shrink, Turn, Fade), and Moving it, Resizing it or Turning it, which record what they act out while the video plays. For the mouse: Click on, Move to, Drag a window, Close a window, or Record my own movement.
- Timeline: drag blocks to move them and their edges to trim, drag over empty space or Shift-click to choose several, drag up or down to change track, hide, mute or lock a track beside its name, S splits, Delete removes, Shift with Delete also closes the gap, M adds a section, Record voice records a voiceover. Ctrl or Command with D duplicates, with Z undoes.
- A selected video with sound has Separate its sound, which allows trimming the sound and the picture at different places.
- Player: Space plays, J, K and L play backward, stop and play forward (press again to go faster), arrows step a frame, F is full screen. The volume slider changes only what they hear, never the video.
- Export (top right) has the same choices as export_video, plus the encoder.
- Settings: Appearance (themes and accent color), Timeline, Projects and export (starting shape, frame rate, length), Save locations, Assistant (Claude or ChatGPT, model, thinking level, image generation), Local AI (models for captions and small text jobs), Other AI apps, ElevenLabs, Updates. Only the user can change these, switch projects or connect accounts.

EDITS (send many in one edit_project call; if one fails, none are applied)
set_project{patch} add_layer{layer,index?} update_layer{id,patch} remove_layer{id} duplicate_layer{id,newId?,start?} split_layer{id,at,newId?} reorder_layer{id,index} caption_text{id,at,text}
add_camera{move} update_camera{id,patch} remove_camera{id} add_audio{clip} update_audio{id,patch} remove_audio{id} split_audio{id,at,newId?} add_marker{marker} update_marker{id,patch} remove_marker{id} remove_asset{id} shift_time{from,by}
detach_audio{id,newId?} attach_audio{id} add_track{track,index?} update_track{id,patch} move_track{id,index} remove_track{id}
Example: {"op":"add_layer","layer":{"id":"term","type":"terminal","start":0.5,"duration":8,"enter":{"preset":"pop"},"lines":[{"kind":"command","text":"npm run build"},{"kind":"success","text":"Done in 1.2s","delay":0.6}]}}
Example: {"op":"add_layer","layer":{"id":"mouse","type":"cursor","duration":12,"x":1700,"y":950,"moves":[{"at":2,"action":"drag","target":"term","x":700,"y":520},{"at":6,"action":"close","target":"term"}]}}

EVERY LAYER
${shared.map(k => '- ' + field(k, text[k])).join('\n')}

${all.map(([name, s]) => `LAYER type "${name}"\n${Object.entries(json(s).properties!).filter(([k]) => !shared.includes(k) && k !== 'type').map(([k, v]) => '- ' + field(k, v)).join('\n')}`).join('\n\n')}

CAMERA MOVE\n- ${field('move', json(cameraMoveSchema))}
TRACK\n- ${field('track', json(trackSchema))}
AUDIO CLIP\n- ${field('clip', json(audioSchema))}
MARKER\n- ${field('marker', json(markerSchema))}
PROJECT SETTINGS\n- ${field('patch', json(settingsSchema))}`
}
