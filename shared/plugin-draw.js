/**
 * Draws one picture with a plugin's own code. The editor runs this in a sealed-off worker, and `npm run plugin` runs the
 * same thing in Node, so what a maker sees when checking is what everyone gets.
 */
export function seeded(n) {
  let a = n >>> 0
  return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
}
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
/** `makeCanvas(w, h)` gives a canvas, and `asset(name)` a file of the plugin. */
export function painter(code, makeCanvas, asset) {
  const canvases = new Map(), ready = new Map()
  return async job => {
    const group = job.box ? 'effects' : 'layers', name = job.use.split('/')[1], def = code[group]?.[name]
    if (typeof def?.draw !== 'function') throw new Error(`The visuals file has no ${group}.${name}. Export it: export const ${group} = { ${/^\w+$/.test(name) ? name : `'${name}'`}: { draw(ctx, f) { } } }`)
    if (!ready.has(def)) ready.set(def, Promise.resolve(def.setup?.({ asset, canvas: makeCanvas })))
    const setup = await ready.get(def)
    // The same picture has to come out every time, in the preview, in the export and when going backwards. So luck starts over for each one.
    const luck = seeded(job.seed); Math.random = luck
    const mode = def.context ?? '2d', key = `${job.slot} ${job.use}`
    let canvas = canvases.get(key)
    if (!canvas) { if (canvases.size > 40) canvases.clear(); canvases.set(key, canvas = makeCanvas(job.pw, job.ph)) }
    if (mode === '2d' || canvas.width !== job.pw || canvas.height !== job.ph) { canvas.width = job.pw; canvas.height = job.ph }
    const ctx = canvas.getContext(mode, mode === '2d' ? undefined : { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true })
    if (!ctx) throw new Error(`This computer can't draw with "${mode}".`)
    if (mode === '2d') ctx.setTransform(job.pw / job.w, 0, 0, job.ph / job.h, 0, 0); else ctx.viewport?.(0, 0, job.pw, job.ph)
    await def.draw(ctx, {
      w: job.w, h: job.h, time: job.time, duration: job.duration, progress: job.progress, frame: Math.round(job.time * job.fps), fps: job.fps, seed: job.seed,
      props: job.props, pictures: job.pictures, picture: job.picture, box: job.box, stage: job.stage, style: job.style, setup, canvas, pixels: { w: job.pw, h: job.ph },
      random: i => seeded(job.seed + Math.imul(i + 1, 2654435761))(), clamp, mix: (a, b, k) => a + (b - a) * k,
      ease: k => { k = clamp(k); return k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2 }, easeOut: k => 1 - (1 - clamp(k)) ** 3,
    })
    return canvas
  }
}
