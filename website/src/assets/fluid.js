// The start screen: liquid graphite with the name floating in it as liquid metal.
// A small fluid simulation runs on the graphics chip. The pointer pushes the liquid, which carries the
// folds and the letters along, and both slowly settle again.

const VERTEX = `#version 300 es
out vec2 uv; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1.; uv = p * .5 + .5; gl_Position = vec4(p, 0, 1); }`
const HEAD = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform vec2 px; uniform float aspect, dt; uniform sampler2D V, D, P;
uniform vec2 from, to, push; uniform float size;
vec2 back() { return uv - dt * texture(V, uv).xy * vec2(1. / aspect, 1.); }
float touch() { vec2 s = vec2(aspect, 1.), a = from * s, b = to * s, p = uv * s, l = b - a; float k = clamp(dot(p - a, l) / max(dot(l, l), 1e-7), 0., 1.); p -= a + l * k; return exp(-dot(p, p) / (size * size)); }
`
// V: speed, in screen heights a second. D: how far the liquid has been carried (xy) and how much it was stirred (z). P: pressure.
const PASSES = {
  move: `void main() { vec2 q = back(), r = vec2(px.x, -px.y); vec2 v = mix(texture(V, q).xy, .25 * (texture(V, q + px).xy + texture(V, q - px).xy + texture(V, q + r).xy + texture(V, q - r).xy), min(.6, dt * 14.)) * exp(-dt * 1.1); o = vec4(clamp(v + push * touch(), -4., 4.), 0, 1); }`,
  curl: `float w(vec2 d) { vec2 a = texture(V, uv + d * px).xy; return d.x != 0. ? a.y * d.x : -a.x * d.y; }
    void main() { o = vec4(.5 * (w(vec2(1, 0)) + w(vec2(-1, 0)) + w(vec2(0, 1)) + w(vec2(0, -1))), 0, 0, 1); }`,
  swirl: `float c(vec2 d) { return texture(P, uv + d * px).x; }
    void main() { vec2 g = vec2(abs(c(vec2(0, 1))) - abs(c(vec2(0, -1))), abs(c(vec2(-1, 0))) - abs(c(vec2(1, 0)))); g /= length(g) + 1e-4; o = vec4(texture(V, uv).xy + g * c(vec2(0)) * dt * 1.4, 0, 1); }`,
  spread: `void main() { o = vec4(.5 * (texture(V, uv + vec2(px.x, 0)).x - texture(V, uv - vec2(px.x, 0)).x + texture(V, uv + vec2(0, px.y)).y - texture(V, uv - vec2(0, px.y)).y), 0, 0, 1); }`,
  press: `void main() { o = vec4((texture(P, uv + vec2(px.x, 0)).x + texture(P, uv - vec2(px.x, 0)).x + texture(P, uv + vec2(0, px.y)).x + texture(P, uv - vec2(0, px.y)).x - texture(D, uv).x) * .25, 0, 0, 1); }`,
  settle: `void main() { vec2 g = .5 * vec2(texture(P, uv + vec2(px.x, 0)).x - texture(P, uv - vec2(px.x, 0)).x, texture(P, uv + vec2(0, px.y)).x - texture(P, uv - vec2(0, px.y)).x); o = vec4(texture(V, uv).xy - g, 0, 1); }`,
  carry: `void main() { vec2 q = back(), r = px * 1.5; vec3 d = mix(texture(D, q).xyz, .25 * (texture(D, q + r).xyz + texture(D, q - r).xyz + texture(D, q + vec2(r.x, -r.y)).xyz + texture(D, q + vec2(-r.x, r.y)).xyz), min(.5, dt * 6.)); vec2 m = (d.xy + texture(V, uv).xy * dt) * exp(-dt * .62); m *= min(1., .75 / (length(m) + 1e-5)); o = vec4(m, min(1.2, d.z * exp(-dt * .85) + touch() * min(1., length(push) * 1.1)), 1); }`,
  show: `uniform sampler2D T; uniform vec4 box; uniform float time, born, near, sweep;
    float folds(vec2 p) {
      p = p * 1.9 + vec2(time * .03, -time * .02);
      for (float i = 1.; i < 5.; i++) p += .8 / i * sin(i * 1.3 * p.yx + vec2(time * .22, -time * .18) + i * vec2(1.7, 2.9));
      return .5 + .5 * sin(p.x * 2.1 + p.y * 1.3);
    }
    float lay(vec2 at) { return folds((at - .5) * vec2(aspect, 1.) - texture(D, at).xy); }
    vec3 name(vec2 at) { vec2 q = (at - box.xy) / box.zw; return q.x < 0. || q.y < 0. || q.x > 1. || q.y > 1. ? vec3(0) : texture(T, vec2(q.x, 1. - q.y)).rgb; }
    void main() {
      vec2 one = vec2(1. / aspect, 1.), e = vec2(.0035, 0); vec3 d = texture(D, uv).xyz;
      float h = lay(uv), gx = lay(uv + e.xy * one) - h, gy = lay(uv + e.yx * one) - h;
      vec3 n = normalize(vec3(-vec2(gx, gy) / e.x * .17, 1.)), look = vec3(0, 0, 1);
      float hand = exp(-pow(length((uv - to) * vec2(aspect, 1.)) / .34, 2.)) * near, warm = clamp(d.z, 0., 1.);
      vec3 amber = vec3(1., .70, .29), silver = vec3(.80, .81, .86);
      vec3 key = normalize(vec3(-.55, .75, .62)), lamp = normalize(vec3((to - uv) * vec2(aspect, 1.), .22));
      float lit = max(dot(n, key), 0.), shine = pow(max(dot(n, normalize(key + look)), 0.), 38.), glow = pow(max(dot(n, normalize(lamp + look)), 0.), 16.);
      vec3 c = mix(vec3(.055, .055, .06), vec3(.31, .31, .335), h * .3 + lit * lit * .7) + silver * shine * .42;
      c += amber * (glow * hand * .5 + warm * (.07 + .55 * shine + .16 * pow(max(0., 1. - n.z), 1.2) * 2.));
      c *= 1. - .45 * smoothstep(.45, 1.15, length((uv - vec2(.5)) * vec2(1.05, 1.2)) * 1.25);

      // The letters. T holds them sharp (r), a little soft (g) and very soft (b).
      vec2 bend = d.xy * .42 / (1. + length(d.xy) * 4.2), at = uv - bend * one, s = vec2(box.w * .012, 0); vec3 t = name(at);
      vec2 slope = vec2(name(at + s.xy * one).g - name(at - s.xy * one).g, name(at + s.yx * one).g - name(at - s.yx * one).g);
      float along = clamp((at.x - box.x) / box.z, 0., 1.), k = clamp(born * 1.9 - along * .9, 0., 1.); k = k * k * (3. - 2. * k);
      float edge = mix(1.04, .5, k), shape = mix(smoothstep(edge - .05, edge + .05, t.g) * step(.001, k), t.r, smoothstep(.75, 1., k));
      c *= 1. - .55 * k * name(at + vec2(-.006 / aspect, .02)).b;
      float mirror = (at.y - box.y) / box.w * 1.5 + h * .85 - slope.y * .95 - slope.x * .35 + gx * 6.;
      float band = .5 + .5 * sin(mirror * 6.2832 + time * .22), line = smoothstep(.2, .85, band);
      vec3 metal = mix(vec3(.50, .505, .54), vec3(.985, .985, 1.), line);
      metal += vec3(.35) * pow(clamp(slope.x * -.5 - slope.y * .8, 0., 1.), 1.4);
      metal -= vec3(.24) * clamp(slope.y * .8 + slope.x * .3, 0., 1.);
      float ray = exp(-pow((along + (at.y - box.y) / box.w * .10 - sweep) / .085, 2.));
      float gold = clamp(ray * .95 + warm * 1.0 + hand * .38 + (1. - smoothstep(.55, 1., k)) * .9, 0., 1.);
      metal = mix(metal, amber * (.62 + .62 * line) + vec3(.10) * line, gold);
      c = mix(c, metal, clamp(shape, 0., 1.));
      c += amber * ray * t.b * .10 * k;
      c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 200.;
      o = vec4(c, 1);
    }`,
}
const NAMES = ['px', 'aspect', 'dt', 'V', 'D', 'P', 'T', 'from', 'to', 'push', 'size', 'box', 'time', 'born', 'near', 'sweep']

/** Returns null when this browser can't run it, and the page then keeps its plain title. */
export function fluid(canvas, title) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' })
  if (!gl || !gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return null
  const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s }
  const vertex = shader(gl.VERTEX_SHADER, VERTEX), programs = {}
  for (const [name, text] of Object.entries(PASSES)) {
    const p = gl.createProgram(); gl.attachShader(p, vertex); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, HEAD + text)); gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.warn('Start screen:', name, gl.getProgramInfoLog(p)); return null }
    programs[name] = { p, at: Object.fromEntries(NAMES.map(n => [n, gl.getUniformLocation(p, n)])) }
  }
  gl.bindVertexArray(gl.createVertexArray())
  const texture = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t }
  const layer = (w, h) => { const t = texture(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null); const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.clear(gl.COLOR_BUFFER_BIT); return { t, f, w, h } }
  const drop = l => { gl.deleteTexture(l.t); gl.deleteFramebuffer(l.f) }

  const letters = texture(); let V, V2, D, D2, P, P2, C, S, aspect = 1, box = [0, 0, 1, 1], quality = 1, on = false, still = false, frame = 0, last = 0, clock = 20, born = 0, slow = 0, lost = false
  const hand = { from: [.5, .5], to: [.5, .5], push: [0, 0], near: 0, seen: -1e9, moved: false }, bursts = []

  /** Draws the title's own letters, exactly where the page has them, into a texture. */
  function write() {
    const r = title.getBoundingClientRect(), W = innerWidth, H = innerHeight, css = getComputedStyle(title), em = parseFloat(css.fontSize), pad = em * .32, dpr = Math.min(2, devicePixelRatio || 1)
    const x0 = r.left - pad, y0 = r.top - pad, w = r.width + pad * 2, h = r.height + pad * 2, sheet = document.createElement('canvas'); sheet.width = Math.min(4096, Math.ceil(w * dpr)); sheet.height = Math.min(4096, Math.ceil(h * dpr))
    const c = sheet.getContext('2d'), k = sheet.width / w, away = sheet.width * 2; c.fillStyle = '#000'; c.fillRect(0, 0, sheet.width, sheet.height); c.globalCompositeOperation = 'lighter'
    c.font = `${css.fontWeight} semi-condensed ${em * k}px "Cue Sans", sans-serif`; const m = c.measureText('C'), share = m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent), node = title.firstChild, range = document.createRange()
    const all = shift => { for (let i = 0; i < node.length; i++) { range.setStart(node, i); range.setEnd(node, i + 1); const b = range.getBoundingClientRect(); c.fillText(node.data[i], (b.left - x0) * k + shift, (b.top - y0 + b.height * share) * k) } }
    c.fillStyle = '#f00'; all(0); c.fillStyle = '#000'
    // Only shadows can be blurred in every browser, so the letters are drawn outside the sheet and their shadows fall on it.
    for (const [color, blur] of [['#0f0', .055], ['#00f', .3]]) { c.shadowColor = color; c.shadowBlur = em * k * blur; c.shadowOffsetX = away; all(-away) }
    gl.bindTexture(gl.TEXTURE_2D, letters); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet)
    box = [x0 / W, 1 - (y0 + h) / H, w / W, h / H]
  }
  function fit() {
    if (lost || !innerWidth || !innerHeight) return
    const W = innerWidth, H = innerHeight, k = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.2e6 / (W * H))) * quality; aspect = W / H
    canvas.width = Math.round(W * k); canvas.height = Math.round(H * k)
    const size = (short) => aspect > 1 ? [Math.round(short * aspect), short] : [short, Math.round(short / aspect)], [a, b] = size(128), [e, f] = size(300)
    if (V?.w !== a || V.h !== b) { for (const l of [V, V2, D, D2, P, P2, C, S]) if (l) drop(l); V = layer(a, b); V2 = layer(a, b); P = layer(a, b); P2 = layer(a, b); C = layer(a, b); S = layer(a, b); D = layer(e, f); D2 = layer(e, f) }
    write(); if (still) draw(0)
  }
  function run(name, target, { V: v, D: d, P: p, ...values } = {}) {
    const { p: program, at } = programs[name], w = target?.w ?? canvas.width, h = target?.h ?? canvas.height
    gl.useProgram(program); gl.bindFramebuffer(gl.FRAMEBUFFER, target?.f ?? null); gl.viewport(0, 0, w, h); gl.uniform2f(at.px, 1 / w, 1 / h); gl.uniform1f(at.aspect, aspect)
    ;[[at.V, v?.t], [at.D, d?.t], [at.P, p?.t], [at.T, name === 'show' && letters]].forEach(([place, t], i) => { if (place && t) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(place, i) } }); gl.activeTexture(gl.TEXTURE0)
    for (const [k, x] of Object.entries(values)) Array.isArray(x) ? gl[`uniform${x.length}f`](at[k], ...x) : gl.uniform1f(at[k], x)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  function stir(dt, from, to, push, size) {
    run('move', V2, { V, dt, from, to, push, size }); [V, V2] = [V2, V]
    run('carry', D2, { V, D, dt: 0, from, to, push, size }); [D, D2] = [D2, D]
  }
  function step(dt, now) {
    let { from, to, push } = hand, size = .085
    // Nobody is stirring: an unseen hand wanders through, so the liquid never stands still.
    if (now - hand.seen > 2200) { const p = t => [.5 + .40 * Math.sin(t * .43) * Math.cos(t * .17), .5 + .36 * Math.sin(t * .61 + 1)]; from = p(clock - dt); to = p(clock); push = [(to[0] - from[0]) * aspect / dt * .022, (to[1] - from[1]) / dt * .022]; size = .14 }
    run('move', V2, { V, dt, from, to, push, size }); [V, V2] = [V2, V]
    for (const b of bursts.splice(0)) for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2, x = Math.cos(a), y = Math.sin(a), p = [b[0] + x * .07 / aspect, b[1] + y * .07]; stir(0, p, [p[0] + x * .1 / aspect, p[1] + y * .1], [x * b[2], y * b[2]], .09) }
    run('curl', C, { V }); run('swirl', V2, { V, P: C, dt }); [V, V2] = [V2, V]
    run('spread', S, { V }); for (let i = 0; i < 16; i++) { run('press', P2, { P, D: S }); [P, P2] = [P2, P] }
    run('settle', V2, { V, P }); [V, V2] = [V2, V]
    run('carry', D2, { V, D, dt, from, to, push: hand.moved ? push : [0, 0], size }); [D, D2] = [D2, D]
    hand.from = [...hand.to]; hand.push = [0, 0]; hand.moved = false
  }
  function draw() {
    const lap = (clock - 20 - 3.2) % 9
    run('show', null, { D, to: hand.to, time: clock, born, near: hand.near, sweep: still || lap < 0 ? -9 : -.3 + lap * .75, box })
  }
  function tick(now) {
    if (!on) return; frame = requestAnimationFrame(tick); const gap = now - last; last = now; if (lost || gap <= 0) return
    const dt = Math.min(gap / 1000, 1 / 30); clock += dt; born = Math.min(1, born + dt / 2.1); hand.near += ((now - hand.seen < 2200 ? 1 : 0) - hand.near) * Math.min(1, dt * 4)
    step(dt, now); draw()
    // A slow graphics chip gets a softer picture instead of a jerky one.
    slow = gap > 24 && gap < 200 ? slow + 1 : Math.max(0, slow - .5); if (slow > 45 && quality > .45) { quality *= .72; slow = 0; fit() }
  }
  addEventListener('pointermove', e => {
    if (!on) return; const now = performance.now(), to = [e.clientX / innerWidth, 1 - e.clientY / innerHeight], fresh = now - hand.seen > 400
    if (fresh) hand.from = to; const gap = Math.max(8, Math.min(60, now - hand.seen)) / 1000, dx = (to[0] - hand.to[0]) * aspect, dy = to[1] - hand.to[1]
    if (!fresh) { hand.push = [dx / gap * .15, dy / gap * .15].map((v, i) => Math.max(-.7, Math.min(.7, v + hand.push[i] * .4))); hand.moved = true }
    hand.to = to; hand.seen = now
  }, { passive: true })
  addEventListener('pointerdown', e => { if (on && e.target !== canvas && !e.target.closest('a, button')) bursts.push([e.clientX / innerWidth, 1 - e.clientY / innerHeight, .8]) }, { passive: true })
  canvas.addEventListener('webglcontextlost', () => { lost = true; on = false; document.body.classList.remove('liquid') })
  let wait; addEventListener('resize', () => { clearTimeout(wait); wait = setTimeout(() => { if (on || still) fit() }, 60) })

  return {
    start() { if (lost || on) return; still = false; on = true; fit(); last = performance.now(); frame = requestAnimationFrame(tick) },
    /** One finished picture without any movement. */
    hold() { on = false; cancelAnimationFrame(frame); if (lost) return; still = true; born = 1; hand.near = 0; fit() },
    stop() { on = still = false; cancelAnimationFrame(frame) },
    again() { born = 0; clock = 20 },
    burst(x, y, force) { bursts.push([x / innerWidth, 1 - y / innerHeight, force]) },
  }
}
