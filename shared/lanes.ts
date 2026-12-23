/**
 * Fits clips into as few rows as possible. With keepOrder, a clip always sits above every earlier one it overlaps,
 * so the rows still show what is drawn on top of what.
 */
export function stack(items: { id: string; start: number; duration: number }[], keepOrder: boolean): Map<string, number> {
  const rows = new Map<string, number>(), done: { from: number; to: number; row: number }[] = []
  for (const c of items) {
    const from = c.start, to = c.start + c.duration, hit = done.filter(d => d.from < to - 0.001 && d.to > from + 0.001).map(d => d.row)
    let row = keepOrder ? Math.max(-1, ...hit) + 1 : 0
    if (!keepOrder) while (hit.includes(row)) row++
    rows.set(c.id, row); done.push({ from, to, row })
  }
  return rows
}
