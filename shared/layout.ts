/** How the editor's panels are arranged. The panels themselves live in web/src/workspace.tsx. */
export const PANEL_IDS = ['media', 'player', 'inspector', 'timeline', 'assistant', 'transcript'] as const
/** Always in the ready-made layouts. The others open when they are asked for. */
export const MAIN_PANELS = ['media', 'player', 'inspector', 'timeline', 'assistant'] as const
export type PanelId = (typeof PANEL_IDS)[number]
/** Titles and the smallest useful size of each panel, in pixels. */
export const PANEL_INFO: Record<PanelId, { title: string; w: number; h: number }> = {
  media: { title: 'Media', w: 182, h: 146 }, player: { title: 'Player', w: 266, h: 186 }, inspector: { title: 'Properties', w: 218, h: 146 },
  timeline: { title: 'Timeline', w: 326, h: 166 }, assistant: { title: 'Assistant', w: 286, h: 226 },
  transcript: { title: 'Transcript', w: 218, h: 146 },
}
/** A place for one or more stacked panels, or a list that is split up. Rows and columns take turns, starting with a row. Sizes are pixels, or a share when 1 or less; one without a size takes what is left. */
export type Plan = { size?: number } & ({ show: PanelId[] } | { split: Plan[] })
export type Preset = 'edit' | 'timeline' | 'chat' | 'tall' | 'story'
export const PRESETS: Record<Preset, { name: string; about: string; plan: Plan[]; out?: PanelId }> = {
  edit: { name: 'Standard', about: 'Everything in its usual place', plan: [{ split: [{ split: [{ show: ['media'], size: 240 }, { show: ['player'] }, { show: ['inspector'], size: 284 }] }, { show: ['timeline'], size: 0.38 }] }, { show: ['assistant'], size: 320 }] },
  timeline: { name: 'Timeline focus', about: 'The timeline fills the window and the player gets a window of its own', out: 'player', plan: [{ show: ['media'], size: 240 }, { split: [{ show: ['player'], size: 0.4 }, { show: ['timeline'] }] }, { show: ['inspector', 'assistant'], size: 300 }] },
  chat: { name: 'Assistant focus', about: 'A wide assistant beside the player', plan: [{ show: ['assistant'], size: 0.34 }, { split: [{ split: [{ show: ['player'] }, { show: ['inspector', 'media'], size: 270 }] }, { show: ['timeline'], size: 0.32 }] }] },
  story: { name: 'Edit by text', about: 'The transcript beside the player', plan: [{ split: [{ split: [{ show: ['transcript', 'media'], size: 290 }, { show: ['player'] }, { show: ['inspector'], size: 290 }] }, { show: ['timeline'], size: 0.36 }] }, { show: ['assistant'], size: 300 }] },
  tall: { name: 'Vertical video', about: 'A tall player for phone videos', plan: [{ split: [{ split: [{ show: ['media'], size: 240 }, { show: ['inspector'] }, { show: ['assistant'], size: 320 }] }, { show: ['timeline'], size: 0.46 }] }, { show: ['player'], size: 0.3 }] },
}

/** Turns a plan into exactly what the docking library saves, for a space of this size. */
export function build(plan: Plan[], width: number, height: number) {
  let n = 0
  const panels: Record<string, object> = {}
  const list = (items: Plan[], w: number, h: number, row: boolean): object[] => {
    const all = row ? w : h, fixed = items.map(i => i.size === undefined ? 0 : Math.round(i.size <= 1 ? i.size * all : i.size)), open = items.filter(i => i.size === undefined).length || 1, rest = Math.max(0, all - fixed.reduce((a, b) => a + b, 0)) / open
    return items.map((i, k) => {
      const size = i.size === undefined ? Math.round(rest) : fixed[k], [iw, ih] = row ? [size, h] : [w, size]
      if ('split' in i) return { type: 'branch', data: list(i.split, iw, ih, !row), size }
      for (const id of i.show) panels[id] = { id, contentComponent: id, tabComponent: 'props.defaultTabComponent', title: PANEL_INFO[id].title, minimumWidth: PANEL_INFO[id].w, minimumHeight: PANEL_INFO[id].h }
      return { type: 'leaf', data: { views: i.show, activeView: i.show[0], id: `g${++n}` }, size }
    })
  }
  return { grid: { root: { type: 'branch', data: list(plan, width, height, true), size: height }, width, height, orientation: 'HORIZONTAL' }, panels, activeGroup: 'g1' }
}

/** Panels of plugins are named after both. They keep their place while the plugin is off. */
const PLUGIN = /^plugin:[a-z0-9-]+\/[a-z0-9-]+$/
type Node = { type?: string; data?: unknown; size?: number }
type Stack = { views?: string[]; activeView?: string; id?: string }
/** A saved layout without the panels this version no longer has, or null when it can't be trusted. */
export function sound(text: string): Record<string, unknown> | null {
  try {
    const j = JSON.parse(text), known = (id: string) => (PANEL_IDS as readonly string[]).includes(id) || PLUGIN.test(id)
    if (!j.grid?.root || !j.panels) return null
    const gone = Object.keys(j.panels).filter(id => !known(id))
    for (const id of Object.keys(j.panels)) if (known(id) && j.panels[id].contentComponent !== (PLUGIN.test(id) ? 'plugin' : id)) return null
    if (!gone.length) return Object.keys(j.panels).length ? j : null
    const stack = (s: Stack) => { s.views = (s.views ?? []).filter(v => !gone.includes(v)); if (!s.views.includes(s.activeView ?? '')) s.activeView = s.views[0]; return s.views.length > 0 }
    const keep = (n: Node): boolean => { if (n.type === 'leaf') return stack(n.data as Stack); n.data = (n.data as Node[]).filter(keep); return (n.data as Node[]).length > 0 }
    const apart = (g: { data?: Stack; grid?: { root: Node } }) => g.data ? stack(g.data) : !!g.grid && keep(g.grid.root)
    if (!keep(j.grid.root)) return null
    for (const k of ['floatingGroups', 'popoutGroups']) if (Array.isArray(j[k])) j[k] = j[k].filter(apart)
    for (const id of gone) delete j.panels[id]
    delete j.activeGroup
    return Object.keys(j.panels).length ? j : null
  } catch { return null }
}
