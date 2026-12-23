// Nothing is remembered between frames: where each piece is follows from the time alone. That is what lets people
// scrub backward, and makes the export match the preview.
const COLORS = { party: ['#ff5d73', '#ffbe55', '#4cc38a', '#4d9bff', '#b78bff', '#ffffff'], gold: ['#ffe9a8', '#f4c95d', '#d99a2b', '#fff7dc'] }

export const layers = {
  burst: {
    draw(ctx, f) {
      const { amount, power, size, fromX, fromY, colors } = f.props
      const paint = COLORS[colors] ?? [f.style.primary, f.style.accent, f.style.text, f.style.accent]
      const unit = Math.min(f.w, f.h) / 1080, drag = 1.6, fall = 420 * unit
      for (let i = 0; i < amount; i++) {
        // Six steady pieces of luck for each paper.
        const luck = k => f.random(i * 6 + k)
        const angle = -Math.PI / 2 + (luck(0) - 0.5) * 2.1, speed = (900 + luck(1) * 2300) * power * unit
        const t = f.time - luck(2) * 0.12
        if (t < 0) continue
        // Air slows the paper down quickly, then it falls at a steady pace and sways.
        const slowed = (1 - Math.exp(-drag * t)) / drag
        const x = f.w * fromX + Math.cos(angle) * speed * slowed + Math.sin(t * (1.5 + luck(3) * 2) + luck(4) * 6) * 26 * unit * Math.min(1, t)
        const y = f.h * fromY + Math.sin(angle) * speed * slowed + fall * (t - slowed) * (0.7 + luck(5) * 0.6)
        if (y > f.h + 60 * unit || x < -60 || x > f.w + 60) continue
        const w = (18 + luck(4) * 18) * size * unit, h = w * (luck(3) < 0.3 ? 1 : 0.55)
        const flip = Math.cos(t * (5 + luck(1) * 7) + luck(2) * 6)
        ctx.save()
        ctx.globalAlpha = f.clamp((f.duration - f.time) / 0.6)
        ctx.translate(x, y)
        ctx.rotate(luck(5) * 6 + t * (luck(0) - 0.5) * 6)
        ctx.scale(1, flip)
        ctx.fillStyle = paint[i % paint.length]
        if (luck(3) > 0.85) { ctx.beginPath(); ctx.arc(0, 0, w / 2, 0, Math.PI * 2); ctx.fill() } else ctx.fillRect(-w / 2, -h / 2, w, h)
        // The back of the paper is a little darker.
        if (flip < 0) { ctx.fillStyle = '#0003'; ctx.fillRect(-w / 2, -h / 2, w, h) }
        ctx.restore()
      }
    },
  },
}
