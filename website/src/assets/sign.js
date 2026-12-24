// The name on the desktop: liquid metal letters standing on the surface, with real shadows.
// Their shape, shadows and shading are worked out once, a strip at a time. After that only the light moves, which is cheap.

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`
// The scene: the surface is z = 0, the word is 1 wide around the middle, and the camera looks down at a slant.
const SCENE = `#version 300 es
precision highp float; uniform vec2 full, mid; uniform float share; uniform vec4 sheet; uniform sampler2D F;
const float TILT = .66, LENS = 2.1; const vec3 KEY = normalize(vec3(-.74, .60, .50));
vec3 eye() { return LENS / share * vec3(0, -sin(TILT), cos(TILT)); }
vec3 ray(vec2 at) { vec2 s = (at - mid * full) / full.y; return normalize(LENS * vec3(0, sin(TILT), -cos(TILT)) + s.x * vec3(1, 0, 0) + s.y * vec3(0, cos(TILT), sin(TILT))); }
vec2 word(vec2 p) { return texture(F, vec2(p.x, -p.y) / sheet.xy + .5).rg; }
`
const BAKE = SCENE + `
layout(location = 0) out vec4 A; layout(location = 1) out vec4 B; layout(location = 2) out vec4 C;
float flat2(vec2 p) { vec2 o = max(abs(p) - sheet.xy * .495, 0.); return word(p).r + length(o); }
float solid(vec3 p) { float r = sheet.w; vec2 q = vec2(flat2(p.xy) + r, p.z - sheet.z + r); return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
vec3 slope(vec3 p) { vec2 e = vec2(.0026, 0); return normalize(vec3(solid(p + e.xyy) - solid(p - e.xyy), solid(p + e.yxy) - solid(p - e.yxy), solid(p + e.yyx) - solid(p - e.yyx))); }
/** How much of the main light arrives. It is soft further away from what blocks it. */
float open(vec3 p) { float t = .003, lit = 1.; for (int i = 0; i < 44; i++) { vec3 q = p + KEY * t; if (q.z > sheet.z) break; float d = solid(q); lit = min(lit, .5 + .5 * d / (.075 * t + .0012)); if (lit <= 0.) break; t += clamp(abs(d) * .8, .0016, .03); } lit = clamp(lit, 0., 1.); return lit * lit * (3. - 2. * lit); }
void main() {
  A = B = C = vec4(0); vec3 o = eye(); vec4 at = vec4(0); float lit = 0.;
  for (int s = 0; s < 4; s++) {
    vec3 d = ray(gl_FragCoord.xy + vec2(s == 0 ? .125 : s == 1 ? -.375 : s == 2 ? .375 : -.125, s == 0 ? .375 : s == 1 ? .125 : s == 2 ? -.125 : -.375));
    float t = (sheet.z + .001 - o.z) / d.z, end = -o.z / d.z; bool hit = false;
    for (int i = 0; i < 130 && t < end; i++) { float h = solid(o + d * t); if (h < .0006) { hit = true; break; } t += h * .9; }
    if (hit) { vec3 p = o + d * t, n = slope(p); A += vec4(n, 1) * .25; at += vec4(p, 1) * .25; lit += open(p + n * .004) * .25; }
  }
  B = vec4(at.xyz, lit);
  vec3 d = ray(gl_FragCoord.xy), p = o - d * o.z / d.z; float near = flat2(p.xy);
  C = vec4(open(p + vec3(0, 0, .0006)), smoothstep(-.004, .055, near), word(p.xy).g, 1);
}`
const LIGHT = SCENE + `
uniform sampler2D A, B, C; uniform vec3 one, two, three; uniform vec2 hand; uniform float time, near, pale; out vec4 o4;
const vec3 AMBER = vec3(1., .70, .29);
/** The gold swells and fades, a little later in each letter. */
float pulse(float x) { float s = .5 + .5 * sin(time * 1.15 - x * 2.6); return s * s * (.35 + .65 * s); }
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy); vec4 a = texelFetch(A, px, 0), b = texelFetch(B, px, 0), c = texelFetch(C, px, 0); vec2 uv = gl_FragCoord.xy / full;
  vec3 o = eye(), d = ray(gl_FragCoord.xy), p = o - d * o.z / d.z, dh = ray(hand * full), h = o + dh * (.10 - o.z) / dh.z;
  // The surface, in the theme's own colors.
  vec3 ground = mix(mix(three, two, uv.y), one, .9 * smoothstep(.95, 0., length((uv - vec2(.28, 1.)) * vec2(1.1, .95))));
  vec2 m = p.xy - vec2(.06, -.04); float beam = .76 + .84 * exp(-dot(m, m) * 3.4);
  ground *= mix(beam, 1. + .1 * (beam - .76), pale) * mix(mix(.17, .50, pale), 1., c.x) * mix(.55, 1., c.y);
  float gold = pulse(p.x), close = exp(-dot(p - h, p - h) * 16.) * near;
  ground += AMBER * gold * (c.z * mix(.72, .36, pale) + c.z * c.z * .55) * mix(1., .8, c.y);
  ground += AMBER * close * mix(.10, .05, pale) * c.y;
  vec3 color = ground;
  if (a.w > 0.) {
    vec3 n = normalize(a.xyz), q = b.xyz / a.w, see = normalize(q - o), back = reflect(see, n), lamp = normalize(h - q); float lit = b.w / a.w, up = smoothstep(.55, .98, n.z);
    float wave = .10 * sin(q.x * 9. + time * .35) + .07 * sin(q.y * 16. - q.x * 7. + time * .27);
    float mirror = q.y * 2.1 + q.x * .35 + wave + back.y * .55 + back.x * .30, line = smoothstep(.2, .85, .5 + .5 * sin(mirror * 6.2832 + time * .22));
    vec3 metal = mix(vec3(.43, .435, .47), vec3(.97, .97, .99), line);
    metal *= mix(.34 + .30 * clamp(dot(n, KEY) + .35, 0., 1.), 1., up) * mix(.58, 1., lit);
    metal += vec3(.75) * pow(max(dot(n, normalize(KEY - see)), 0.), 26.) * lit;
    float touch = exp(-dot(q - h, q - h) * 26.) * near, g = clamp(pulse(q.x) * 1.05 + touch * .7, 0., 1.);
    vec3 hot = AMBER * (.60 + .62 * line) + vec3(.10) * line; hot *= mix(.62, 1., up); hot += AMBER * .16 * (1. - up);
    metal = mix(metal, hot, g) + vec3(1., .86, .6) * pow(max(dot(n, normalize(lamp - see)), 0.), 22.) * near * .4;
    color = mix(ground, metal, clamp(a.w, 0., 1.));
  }
  color += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 200.;
  o4 = vec4(color, 1);
}`

/** Distance to the edge of the letters for every spot on the sheet, from Felzenszwalb and Huttenlocher's method. */
function distances(grid, w, h) {
  const n = Math.max(w, h), f = new Float64Array(n), z = new Float64Array(n + 1), v = new Uint32Array(n)
  const line = (from, step, len) => {
    v[0] = 0; z[0] = -1e20; z[1] = 1e20; f[0] = grid[from]
    for (let q = 1, k = 0, s; q < len; q++) { f[q] = grid[from + q * step]; do { const r = v[k]; s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2 } while (s <= z[k] && --k > -1); k++; v[k] = q; z[k] = s; z[k + 1] = 1e20 }
    for (let q = 0, k = 0; q < len; q++) { while (z[k + 1] < q) k++; const r = v[k]; grid[from + q * step] = f[r] + (q - r) ** 2 }
  }
  for (let x = 0; x < w; x++) line(x, w, h); for (let y = 0; y < h; y++) line(y * w, 1, w)
}
function shape(text) {
  const w = 1280, em = 260, sheet = document.createElement('canvas'), c = sheet.getContext('2d', { willReadFrequently: true }), font = `700 semi-condensed ${em}px "Cue Sans", sans-serif`
  c.font = font; const at = [...text].map((_, i) => c.measureText(text.slice(0, i)).width - i * em * .012), wide = c.measureText(text).width - (text.length - 1) * em * .012, h = Math.round(em * 1.75); sheet.width = w; sheet.height = h
  c.font = font; c.fillStyle = '#000'; c.fillRect(0, 0, w, h); c.globalCompositeOperation = 'lighter'
  const all = shift => [...text].forEach((l, i) => c.fillText(l, (w - wide) / 2 + at[i] + shift, h / 2 + em * .27))
  c.fillStyle = '#f00'; all(0); c.fillStyle = '#000'; c.shadowOffsetX = w * 2; for (const [color, blur] of [['#0f0', .5], ['#00f', .16]]) { c.shadowColor = color; c.shadowBlur = em * blur; all(-w * 2) }
  const px = c.getImageData(0, 0, w, h).data, out = new Float64Array(w * h), inn = new Float64Array(w * h), data = new Float32Array(w * h * 2)
  for (let i = 0; i < w * h; i++) { const a = px[i * 4] / 255; out[i] = a >= 1 ? 0 : a <= 0 ? 1e20 : Math.max(0, .5 - a) ** 2; inn[i] = a <= 0 ? 0 : a >= 1 ? 1e20 : Math.max(0, a - .5) ** 2 }
  distances(out, w, h); distances(inn, w, h); let far = new Float32Array(w * h), next = new Float32Array(w * h); for (let i = 0; i < w * h; i++) far[i] = Math.sqrt(out[i]) - Math.sqrt(inn[i])
  // A little smoothing keeps the sides of the letters clean.
  for (const step of [1, w, 1, w]) { for (let i = 0; i < w * h; i++) next[i] = i < step * 2 || i >= w * h - step * 2 ? far[i] : (far[i - 2 * step] + far[i + 2 * step] + 4 * (far[i - step] + far[i + step]) + 6 * far[i]) / 16; [far, next] = [next, far] }
  for (let i = 0; i < w * h; i++) { data[i * 2] = far[i] / wide; data[i * 2 + 1] = px[i * 4 + 1] / 255 * .75 + px[i * 4 + 2] / 255 * .25 }
  return { w, h, data, sheet: [w / wide, h / wide, .30 * em / wide, .028 * em / wide] }
}

/** Returns null when this browser can't run it. covered() says whether something hides the whole desktop. */
export function sign(canvas, text, covered) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false }); if (!gl || !gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return null
  const program = body => {
    const p = gl.createProgram(); for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, body]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s) } gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.warn('Desktop letters:', gl.getProgramInfoLog(p)); return null }
    const names = {}; return { p, at: n => names[n] ??= gl.getUniformLocation(p, n) }
  }
  const bake = program(BAKE), light = program(LIGHT); if (!bake || !light) return null
  gl.bindVertexArray(gl.createVertexArray())
  const texture = filter => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); return t }
  const letters = shape(text), F = texture(gl.LINEAR); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.getExtension('OES_texture_float_linear') ? gl.RG32F : gl.RG16F, letters.w, letters.h, 0, gl.RG, gl.FLOAT, letters.data); letters.data = null
  const baked = [0, 1, 2].map(() => texture(gl.NEAREST)), target = gl.createFramebuffer(), STRIPS = 20
  let strip = 0, on = false, lost = false, still = false, frame = 0, last = 0, clock = 0, colors = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], pale = 0, place = { mid: [.5, .5], share: 1 }
  const hand = { to: [.5, .5], at: [.5, .5], near: 0, seen: -1e9 }

  const scene = p => { gl.useProgram(p.p); gl.uniform2f(p.at('full'), canvas.width, canvas.height); gl.uniform2f(p.at('mid'), ...place.mid); gl.uniform1f(p.at('share'), place.share); gl.uniform4f(p.at('sheet'), ...letters.sheet); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, F); gl.uniform1i(p.at('F'), 0) }
  function fit() {
    const W = innerWidth, H = innerHeight; if (lost || !W || !H) return
    const k = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.2e6 / (W * H))), tall = W <= 760; canvas.width = Math.round(W * k); canvas.height = Math.round(H * k)
    // On a phone the letters stand below the icons, otherwise between the icons and the note.
    place = tall ? { mid: [.5, .37], share: .80 * W / H } : { mid: [W > 1100 ? .5 : .56, .50], share: Math.min(W > 1100 ? .54 * W : .62 * W, 1.15 * H) / H }
    for (const t of baked) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, canvas.width, canvas.height, 0, gl.RGBA, gl.HALF_FLOAT, null) }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target); baked.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]); strip = 0
  }
  function work() {
    scene(bake); gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, canvas.width, canvas.height); gl.enable(gl.SCISSOR_TEST)
    const a = Math.floor(canvas.height * strip / STRIPS), b = Math.floor(canvas.height * ++strip / STRIPS); gl.scissor(0, a, canvas.width, b - a); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.SCISSOR_TEST)
  }
  function draw() {
    scene(light); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height)
    baked.forEach((t, i) => { gl.activeTexture(gl.TEXTURE1 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(light.at('ABC'[i]), i + 1) })
    ;['one', 'two', 'three'].forEach((n, i) => gl.uniform3f(light.at(n), ...colors[i])); gl.uniform2f(light.at('hand'), ...hand.at); gl.uniform1f(light.at('time'), clock); gl.uniform1f(light.at('near'), hand.near); gl.uniform1f(light.at('pale'), pale)
    gl.drawArrays(gl.TRIANGLES, 0, 3); canvas.classList.add('ready')
  }
  function tick(now) {
    if (!on || lost) return; frame = requestAnimationFrame(tick)
    if (strip < STRIPS) { work(); last = now; if (strip < STRIPS) return }
    // The pulse is slow, so half the frames are enough until the pointer moves.
    const busy = now - hand.seen < 1500, gap = now - last; if (covered() || gap < (busy ? 5 : 28)) return
    last = now; const dt = Math.min(gap / 1000, .1); clock += dt; hand.near += ((busy ? 1 : 0) - hand.near) * Math.min(1, dt * 4); for (const i of [0, 1]) hand.at[i] += (hand.to[i] - hand.at[i]) * Math.min(1, dt * 12)
    draw(); if (still) on = false
  }
  addEventListener('pointermove', e => { hand.to = [e.clientX / innerWidth, 1 - e.clientY / innerHeight]; hand.seen = performance.now() }, { passive: true })
  canvas.addEventListener('webglcontextlost', () => { lost = true; on = false; canvas.classList.remove('ready') })
  let wait, seen = ''; addEventListener('resize', () => { clearTimeout(wait); wait = setTimeout(() => { if (seen) api.start(still) }, 80) })
  const api = {
    /** With calm, one finished picture and no movement. */
    start(calm) {
      if (lost) return; const size = innerWidth + 'x' + innerHeight; if (seen !== size) { seen = size; fit() } still = calm; if (calm) { clock = 1.9; hand.near = 0; hand.seen = -1e9 }
      api.paint(); if (!on) { on = true; last = performance.now(); cancelAnimationFrame(frame); frame = requestAnimationFrame(tick) }
    },
    stop() { on = false; cancelAnimationFrame(frame) },
    /** Reads the theme's colors again. */
    paint() {
      const css = getComputedStyle(document.documentElement); colors = ['--sky-1', '--sky-2', '--sky-3'].map(v => css.getPropertyValue(v).trim().match(/[0-9a-f]{2}/gi).map(x => parseInt(x, 16) / 255)); pale = colors[1][0] > .5 ? 1 : 0
      if (still && !on && seen && !lost && strip >= STRIPS) draw()
    },
  }
  return api
}
