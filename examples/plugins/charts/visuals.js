const FONT = "'Inter', 'Helvetica Neue', 'Segoe UI', sans-serif"
const pretty = (n, like) => n.toLocaleString('en-US', { maximumFractionDigits: Number.isInteger(like) ? 0 : 1, minimumFractionDigits: Number.isInteger(like) ? 0 : 1 })
/** Makes the letters smaller until they fit. */
const fit = (ctx, text, size, weight, room) => { do ctx.font = `${weight} ${size}px ${FONT}`; while (ctx.measureText(text).width > room && (size *= 0.94) > 8) }
const read = text => text.split(/\n|,/).map(l => /^(.*?)[\s:=]*(-?[\d.]+)\s*$/.exec(l.trim())).filter(Boolean).map(m => ({ name: m[1], value: Math.max(0, Number(m[2]) || 0) })).slice(0, 24)

export const layers = {
  bars: {
    draw(ctx, f) {
      const { title, unit, color, best, card, ink } = f.props, rows = read(f.props.data), pad = f.w * 0.06
      const show = f.easeOut(f.time / 0.4)
      ctx.globalAlpha = show
      ctx.fillStyle = card
      ctx.beginPath(); ctx.roundRect(0, 0, f.w, f.h, f.h * 0.05); ctx.fill()
      const head = title ? f.h * 0.2 : f.h * 0.1
      ctx.fillStyle = ink; ctx.textBaseline = 'middle'
      if (title) { fit(ctx, title, f.h * 0.08, 700, f.w - pad * 2); ctx.fillText(title, pad, head * 0.6) }
      if (!rows.length) return
      const top = head + f.h * 0.09, bottom = f.h * 0.86, high = Math.max(...rows.map(r => r.value), 1e-9)
      const step = (f.w - pad * 2) / rows.length, wide = step * 0.62
      ctx.textAlign = 'center'
      ctx.strokeStyle = ink; ctx.globalAlpha = show * 0.18; ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(pad, bottom); ctx.lineTo(f.w - pad, bottom); ctx.stroke()
      ctx.globalAlpha = show
      rows.forEach((r, i) => {
        const grown = f.easeOut((f.time - 0.25 - i * 0.12) / 0.8), x = pad + step * (i + 0.5), tall = Math.max(2, (bottom - top) * r.value / high * grown)
        ctx.fillStyle = r.value === high ? best : color
        ctx.beginPath(); ctx.roundRect(x - wide / 2, bottom - tall, wide, tall, [Math.min(14, wide / 5, tall), Math.min(14, wide / 5, tall), 0, 0]); ctx.fill()
        ctx.fillStyle = ink
        fit(ctx, r.name, f.h * 0.05, 500, step * 0.94); ctx.fillText(r.name, x, bottom + f.h * 0.065)
        if (grown > 0.02) { const text = pretty(r.value * grown, r.value) + unit; fit(ctx, text, f.h * 0.055, 700, step * 0.94); ctx.fillText(text, x, bottom - tall - f.h * 0.045) }
      })
    },
  },
  counter: {
    draw(ctx, f) {
      const { from, to, seconds, before, after, text, color } = f.props, k = f.easeOut(f.time / seconds), whole = Number.isInteger(from) && Number.isInteger(to)
      const n = before + pretty(f.mix(from, to, k), whole ? 1 : 0.5) + after
      ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      // Sized for the longest it will get, so the letters don't change size while it counts.
      const longest = before + pretty(Math.abs(to) > Math.abs(from) ? to : from, whole ? 1 : 0.5) + after
      fit(ctx, longest, f.h * 0.55, 800, f.w * 0.96)
      ctx.globalAlpha = f.clamp(f.time / 0.2)
      ctx.fillText(n, f.w / 2, text ? f.h * 0.4 : f.h / 2)
      if (text) { fit(ctx, text, f.h * 0.14, 500, f.w * 0.94); ctx.globalAlpha *= 0.8; ctx.fillText(text, f.w / 2, f.h * 0.82) }
    },
  },
}
