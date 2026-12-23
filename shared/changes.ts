/** The update log in Settings, newest first. Every version that is published needs an entry here. */
export type Change = { version: string; date: string; added?: string[]; fixed?: string[]; notes?: string[] }

export const CHANGES: Change[] = [
  { version: '0.3.0-beta.5', date: '2026-12-23',
    added: ['The assistant finds more of the sounds you already have, so it spends fewer ElevenLabs credits', "When a saved sound doesn't suit the moment, the assistant makes a better one, swaps it in and saves it to your library"] },
  { version: '0.3.0-beta.4', date: '2026-12-23',
    added: ['Attach pictures, videos, sounds and text to a message: drop them on the assistant, paste them, or use the paper clip. Choose whether each is only to look at, or to use in the video', 'Attach the frame at the playhead, and draw arrows and boxes on it to show what you mean', "One undo takes back everything the assistant changed in a reply. There's also a button for it in the chat", 'J, K and L play backward, stop and play forward. Press again to go faster, up to 8 times. Hold K and tap J or L to move one frame', 'Music gets quieter by itself while someone speaks. New music and voiceovers are set up for it. For other sounds, select them and use the settings on the right'],
    notes: ['Projects opened in this version no longer open in earlier ones. The old project file is kept beside the new one'] },
  { version: '0.3.0-beta.3', date: '2026-12-23',
    added: ['Real tracks. Drag a block up or down to change its track, and hide, mute or lock a whole track beside its name', "Separate a video's sound to trim it on its own. The two still move and split together", 'Shift + Delete removes clips and closes the gap they leave', 'On Windows, a title bar that is part of the app and matches your theme', 'On computers with two graphics cards, Cuelight uses the faster one. Settings > Projects and export shows which card is in use', 'A sound library. Every sound you generate is kept, and you can use it in any video without spending credits again. The assistant looks there first', 'A beta channel in Settings > Updates. Turn it on to get beta versions automatically, or go back to the latest stable version'],
    notes: ['Projects opened in this version no longer open in earlier ones. The old project file is kept beside the new one'] },
  { version: '0.3.0-beta.2', date: '2026-12-23',
    added: ['An update log, here in Settings', 'Exports are drawn and encoded by your graphics card: about 7 times faster in 4K, and twice as fast in 1080p'],
    fixed: ['Footage that does not say how its colors are stored now has the same colors in the preview and the export'] },
  { version: '0.3.0-beta.1', date: '2026-12-23',
    added: ['Make videos in 2K and 4K. Your layout stays the same', 'Large footage keeps its full-quality original, which exports use', 'HDR footage is converted to normal color'],
    fixed: ['Unevenly filmed phone footage no longer plays choppily'],
    notes: ['Projects opened in this version no longer open in 0.2.2. The old project file is kept beside the new one', 'Import older clips again to export them in full quality'] },
  { version: '0.2.2', date: '2026-12-23',
    fixed: ['On a Mac, your real cursor no longer shows under the one Cuelight draws in screen recordings', 'The mouse in screen recordings moves much more smoothly, and still lands on every click', 'Cuelight stays in the Dock and app switcher during and after a recording', 'A mouse that never moves is still shown on the recording'],
    notes: ['On Windows, screen recordings show only your real mouse'] },
  { version: '0.2.1', date: '2026-12-23',
    added: ['The assistants know every feature of the app, and can tell you which button to press', 'The volume slider shows clearly how loud it is'],
    fixed: ['Text typed in the right panel is kept when you click the picture', 'Shortcuts keep working after you use a slider', 'You can select things when the playhead is at the end', 'The camera aims at the right place for windows that are still arriving', 'Resizing something you have turned works the right way round', 'Splitting windows or the mouse keeps dragged windows where they belong', 'Making room in the timeline moves later mouse actions too', "Exports show a clip's last frame once it has run out"] },
  { version: '0.2.0', date: '2026-12-23',
    added: ['Record your screen, or act out a motion and have it played back', 'Preview files, enlarge the player or go full screen, and change the volume', 'Set up the camera by dragging a frame, and direct the mouse by pointing', 'The assistant asks questions and finishes the steps it starts', 'Connect other AI apps through MCP', 'Automatic updates, and a theme and icon that follow your computer'] },
]
