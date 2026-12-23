/** What each tool is called in the panel. An empty name isn't shown, because the panel shows it another way. */
const NAMES: Record<string, string> = {
  get_guide: 'Read the editing guide', get_project: 'Looked at the project', render_frames: 'Checked frames', create_visual: 'Drew a visual', create_image: 'Created an image',
  create_sound_effects: 'Made sound effects', create_code_sounds: 'Made sounds with code', create_music: 'Made music', create_voiceover: 'Recorded a voiceover', sound_library: 'Looked in the sound library', use_saved_sounds: 'Used saved sounds', sound_info: 'Checked voices and credits',
  get_transcript: 'Read what is said', add_captions: 'Added captions', local_help: 'Handed a small job to the local AI',
  transcribe_and_index_clip: 'Listened to a file', find_pauses: 'Looked for pauses', cut_by_transcript: 'Cut the video', apply_caption_style: 'Styled the captions', track_and_pin: 'Followed something in a video', reframe_video: 'Kept someone in view', find_beats: 'Found the beat', check_video: 'Checked the video',
  analyze_video: 'Studied how the video is made', list_styles: 'Looked at the styles', apply_style: 'Applied a style', get_style_playbook: 'Read the style\'s rules', save_style_from_project: 'Saved a style', list_characters: 'Looked at the characters', spawn_character: 'Added a character', equip_character: 'Changed an outfit', animate_character: 'Animated a character', bind_character_lipsync: 'Made a character speak',
  create_3d_stage: 'Added a 3D scene', spawn_3d_asset: 'Added to the 3D scene', place_2d_in_3d: 'Placed a layer in 3D', animate_3d_camera: 'Moved the 3D camera',
  watch_reference: 'Studied a reference video', look_at_reference: 'Looked closer at the reference',
  undo: 'Used undo', export_video: 'Started an export', export_status: 'Checked the export', edit_project: 'Edited the video', import_file: 'Imported a file', use_attachment: 'Added your file to the project', set_tasks: '',
}
export function stepLabel(tool: string, input: Record<string, unknown>) {
  const name = tool.replace(/^mcp__cuelight__/, '')
  if (['edit_project', 'create_sound_effects', 'create_code_sounds', 'create_music', 'create_voiceover', 'use_saved_sounds', 'cut_by_transcript'].includes(name) && input.label) return String(input.label)
  if (name === 'create_image' && input.name) return `Created ${String(input.name)}`
  if (name === 'create_visual' && input.name) return `Drew ${String(input.name)}`
  if (name === 'ask_user') return `Asked: ${String(input.question ?? 'a question')}`
  if (name === 'render_frames' && Array.isArray(input.times)) return `Checked ${input.times.length === 1 ? 'a frame' : `${input.times.length} frames`}`
  return NAMES[name] ?? name
}
