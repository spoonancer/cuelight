// Runs out of sight, apart from the panel. The panel, the command and the assistant's tool all use the same function.
const clock = t => { const s = Math.floor(t), h = Math.floor(s / 3600), two = n => String(n).padStart(2, '0'); return `${h ? `${h}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}` }

async function chapters(cuelight) {
  const { markers, settings } = await cuelight.project(), list = [...markers].sort((a, b) => a.at - b.at), wrong = []
  // YouTube wants the first chapter at 0:00, three or more of them, and ten seconds for each.
  if (list.length && list[0].at >= 1) { list.unshift({ at: 0, name: 'Intro' }); wrong.push('The first chapter has to start at 0:00, so "Intro" was added.') }
  if (list.length < 3) wrong.push('YouTube only shows chapters when there are at least three.')
  if (list.some((m, i) => (list[i + 1]?.at ?? settings.duration) - m.at < 10)) wrong.push('Each chapter has to last at least ten seconds.')
  return { text: list.map(m => `${clock(m.at)} ${m.name}`).join('\n'), wrong, name: settings.name }
}

export const calls = { read: (_, cuelight) => chapters(cuelight) }
export const commands = {
  async save(_, cuelight) {
    const { text, name } = await chapters(cuelight)
    if (!text) return 'There are no sections yet. Press M to add one at the playhead.'
    return `Saved ${await cuelight.saveFile(`${name} chapters.txt`, text)} in your exports folder.`
  },
}
export const tools = {
  async get(_, cuelight) { const { text, wrong } = await chapters(cuelight); return [text || 'The project has no sections yet.', ...wrong].join('\n') },
}
