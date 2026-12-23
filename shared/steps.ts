/** What each tool is called in the panel. An empty name isn't shown, because the panel shows it another way. */
const NAMES: Record<string, string> = {
  get_guide: 'Read the editing guide', get_project: 'Looked at the project', render_frames: 'Checked frames', create_visual: 'Drew a visual', create_image: 'Created an image',
  create_sound_effects: 'Made sound effects', create_code_sounds: 'Made sounds with code', create_music: 'Made music', create_voiceover: 'Recorded a voiceover', sound_library: 'Looked in the sound library', use_saved_sounds: 'Used saved sounds', sound_info: 'Checked voices and credits',
  get_transcript: 'Read what is said', add_captions: 'Added captions', local_help: 'Handed a small job to the local AI',
  undo: 'Used undo', export_video: 'Started an export', export_status: 'Checked the export', edit_project: 'Edited the video', import_file: 'Imported a file', use_attachment: 'Added your file to the project', set_tasks: '',
}
export function stepLabel(tool: string, input: Record<string, unknown>) {
  const name = tool.replace(/^mcp__cuelight__/, '')
  if (['edit_project', 'create_sound_effects', 'create_code_sounds', 'create_music', 'create_voiceover', 'use_saved_sounds'].includes(name) && input.label) return String(input.label)
  if (name === 'create_image' && input.name) return `Created ${String(input.name)}`
  if (name === 'create_visual' && input.name) return `Drew ${String(input.name)}`
  if (name === 'ask_user') return `Asked: ${String(input.question ?? 'a question')}`
  if (name === 'render_frames' && Array.isArray(input.times)) return `Checked ${input.times.length === 1 ? 'a frame' : `${input.times.length} frames`}`
  return NAMES[name] ?? name
}
