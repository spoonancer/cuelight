import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-react'
import { TOKENS } from '../../shared/schema.ts'
import { paint, tokensOf } from '../../shared/style.ts'
import { useView } from './client.ts'

export const STYLE_COLORS = { primary: 'Style main', accent: 'Style accent', bg: 'Style back', text: 'Style text' }
export type Opt = { v: string | number; label: string }
export type Field = { key: string; label: string; kind: 'num' | 'text' | 'area' | 'color' | 'pick' | 'check' | 'range'; options?: Opt[]; step?: number; min?: number; max?: number; wide?: boolean; slide?: [number, number] }
export type Row = Record<string, unknown>
export const nice = (s: string) => ({ inOut: 'Smooth', in: 'Speed up', out: 'Slow down', linear: 'Steady', w: 'Width', h: 'Height', x: 'Left–right', y: 'Up–down' } as Record<string, string>)[s] ?? (s[0].toUpperCase() + s.slice(1)).replace('-', ' ')
export const opts = (a: readonly (string | number)[]): Opt[] => a.map(v => ({ v, label: nice(String(v)) }))
export const n = (key: string, label: string, step = 1, min?: number, max?: number): Field => ({ key, label, kind: 'num', step, min, max })
export const slide = (key: string, label: string, lo: number, hi: number, step: number, min = lo, max = hi): Field => ({ key, label, kind: 'num', step, min, max, wide: true, slide: [lo, hi] })
export const t = (key: string, label: string): Field => ({ key, label, kind: 'text', wide: true })
export const area = (key: string, label: string): Field => ({ key, label, kind: 'area', wide: true })
export const c = (key: string, label: string): Field => ({ key, label, kind: 'color' })
export const pick = (key: string, label: string, a: readonly (string | number)[] | Opt[]): Field => ({ key, label, kind: 'pick', options: typeof a[0] === 'object' ? a as Opt[] : opts(a as string[]) })
export const check = (key: string, label: string): Field => ({ key, label, kind: 'check' })
export const THEME = pick('theme', 'Theme', ['light', 'dark'])

/** Choosing something else on the picture takes the panel away before a box can say it was left, so what was typed is kept here. */
export function useKeep(save: () => void) {
  const last = useRef(save); last.current = save
  useEffect(() => () => last.current(), [])
}
export function Num({ value, set, f }: { value: number; set: (v: number) => void; f: Field }) {
  const shown = String(Math.round(value * 1000) / 1000), [s, setS] = useState(shown)
  useEffect(() => setS(shown), [shown])
  const save = () => { const v = Number(s); if (s.trim() === '' || !Number.isFinite(v)) return setS(shown); const k = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, v)); setS(String(k)); if (String(k) !== shown) set(k) }
  useKeep(save)
  return <input inputMode="decimal" value={s} onChange={e => setS(e.target.value)} onBlur={save} onKeyDown={e => {
    if (e.key === 'Enter') save()
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); set(Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, Math.round((value + (e.key === 'ArrowUp' ? 1 : -1) * (f.step ?? 1) * (e.shiftKey ? 10 : 1)) * 1000) / 1000))) }
  }} />
}
/** A slider for things that are easier to feel than to type. The box beside it still takes an exact number. */
export function Slide({ value, set, f }: { value: number; set: (v: number) => void; f: Field }) {
  const [v, setV] = useState(value), [lo, hi] = f.slide!
  useEffect(() => setV(value), [value])
  const save = () => { if (v !== value) set(v) }
  return <span className="slide"><input type="range" aria-label={f.label} min={lo} max={hi} step={f.step ?? 0.01} value={Math.min(hi, Math.max(lo, v))} onChange={e => setV(+e.target.value)} onPointerUp={save} onKeyUp={save} onBlur={save} /><Num value={v} set={set} f={f} /></span>
}
export function Text({ value, set, area }: { value: string; set: (v: string) => void; area?: boolean }) {
  const [s, setS] = useState(value)
  useEffect(() => setS(value), [value])
  const save = () => { if (s !== value) set(s) }
  useKeep(save)
  return area ? <textarea rows={Math.min(12, Math.max(2, s.split('\n').length))} value={s} onChange={e => setS(e.target.value)} onBlur={save} />
    : <input value={s} onChange={e => setS(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') save() }} />
}
export function Color({ value, set }: { value: string; set: (v: string) => void }) {
  const p = useView()?.project, real = p ? paint(tokensOf(p), value) : value, hex = /^#[0-9a-f]{6}/i.test(real) ? real.slice(0, 7) : '#ffffff', [s, setS] = useState(hex)
  useEffect(() => setS(hex), [hex])
  const save = () => { if (s !== hex) set(s) }
  useKeep(save)
  return <span className="color"><input type="color" value={s} aria-label="Color" onChange={e => setS(e.target.value)} onBlur={save} /><Text value={value} set={set} />
    <select className="named" aria-label="Color of the style" title="Use a color of the project's style" value={value[0] === '$' ? value : ''} onChange={e => set(e.target.value || hex)}><option value="">Own color</option>{TOKENS.map(k => <option key={k} value={`$${k}`}>{STYLE_COLORS[k]}</option>)}</select></span>
}
export function Control({ f, row, set }: { f: Field; row: Row; set: (patch: Row) => void }) {
  const v = row[f.key], put = (x: unknown) => set({ [f.key]: x })
  if (f.kind === 'check') return <label className="check"><input type="checkbox" checked={!!v} onChange={e => put(e.target.checked)} />{f.label}</label>
  return <label className={f.wide ? 'field wide' : 'field'}><span>{f.label}</span>
    {f.kind === 'num' && f.slide ? <Slide value={Number(v)} set={put} f={f} /> : f.kind === 'num' ? <Num value={Number(v)} set={put} f={f} /> : f.kind === 'color' ? <Color value={String(v ?? '#000000')} set={put} />
      : f.kind === 'pick' ? <select value={String(v)} onChange={e => put(f.options!.find(o => String(o.v) === e.target.value)!.v)}>{f.options!.map(o => <option key={o.v} value={String(o.v)}>{o.label}</option>)}</select>
        : <Text value={String(v ?? '')} set={put} area={f.kind === 'area'} />}
  </label>
}
export const Fields = ({ list, row, set }: { list: Field[]; row: Row; set: (p: Row) => void }) => <div className="fields">{list.map(f => <Control key={f.key} f={f} row={row} set={set} />)}</div>

export function List({ title, rows, fields, blank, set, add, open }: { title: string; open?: boolean; rows: Row[]; fields: Field[] | ((r: Row) => Field[]); blank: () => Row; set: (rows: Row[]) => void; add: string }) {
  return <details className="group" open={open ?? (rows.length > 0 || undefined)}><summary>{title}<small>{rows.length || ''}</small></summary>
    {rows.map((r, i) => <div className="item" key={i}>
      <Fields list={typeof fields === 'function' ? fields(r) : fields} row={r} set={p => set(rows.map((x, j) => j === i ? { ...x, ...p } : x))} />
      <div className="itemtools">
        <button className="icon" aria-label="Move up" disabled={!i} onClick={() => set(rows.map((x, j) => j === i - 1 ? rows[i] : j === i ? rows[i - 1] : x))}><ChevronUp /></button>
        <button className="icon" aria-label="Move down" disabled={i === rows.length - 1} onClick={() => set(rows.map((x, j) => j === i + 1 ? rows[i] : j === i ? rows[i + 1] : x))}><ChevronDown /></button>
        <button className="icon" aria-label="Remove" onClick={() => set(rows.filter((_, j) => j !== i))}><X /></button>
      </div></div>)}
    <button className="add" onClick={() => set([...rows, blank()])}><Plus />{add}</button>
  </details>
}

