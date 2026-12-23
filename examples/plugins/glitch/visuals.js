// An effect gets the layer as f.picture, on a clear picture the size of the whole stage. f.box says where the layer is.
// Pictures arrive with their first row at the top, so `at` counts from the top left too. WebGL's own flip doesn't work on them.
const VERTEX = `attribute vec2 p; varying vec2 at; void main() { at = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`
const TELEVISION = `precision highp float; varying vec2 at; uniform sampler2D picture; uniform vec4 box; uniform float bulge, lines, time, high;
vec4 look(vec2 q) { return q.x < 0. || q.y < 0. || q.x > 1. || q.y > 1. ? vec4(0.) : texture2D(picture, q); }
void main() {
  vec2 c = (at - box.xy) / box.zw, q = box.xy + c * (1. + bulge * dot(c, c) * .5) * box.zw;
  float off = .0012 * (1. + dot(c, c));
  vec4 m = look(q); vec4 r = look(q + vec2(off, 0.)), b = look(q - vec2(off, 0.));
  vec4 o = vec4(r.r, m.g, b.b, max(m.a, max(r.a, b.a)));
  o.rgb *= 1. - lines * (.5 + .5 * sin(at.y * high * 1.6 + time * 9.));
  o.rgb *= 1. - bulge * dot(c, c) * .35;
  gl_FragColor = min(o, o.a);
}`

export const effects = {
  signal: {
    // Runs once. What it returns is f.setup from then on.
    setup: ({ canvas }) => ({ canvas }),
    draw(ctx, f) {
      const { strength, often } = f.props, beat = Math.floor(f.time * 12), on = strength > 0 && f.random(beat * 97) < often
      if (!on) return ctx.drawImage(f.picture, 0, 0, f.w, f.h)
      const luck = i => f.random(beat * 97 + i), k = f.w / f.pixels.w, { box } = f, top = box.y - box.h / 2
      // One color at a time, each a little to the side. "lighter" adds them back together.
      const sheet = tint => { const c = f.setup.canvas(f.pixels.w, f.pixels.h), x = c.getContext('2d'); x.globalCompositeOperation = 'copy'; x.drawImage(f.picture, 0, 0); x.globalCompositeOperation = 'multiply'; x.fillStyle = tint; x.fillRect(0, 0, c.width, c.height); x.globalCompositeOperation = 'destination-in'; x.drawImage(f.picture, 0, 0); return c }
      const apart = (4 + luck(1) * 12) * strength
      ctx.globalCompositeOperation = 'lighter'
      for (const [tint, dx] of [['#ff0000', -apart], ['#00ff00', 0], ['#0000ff', apart]]) {
        const c = sheet(tint)
        for (let y = top - 40, i = 0; y < top + box.h + 40; i++) {
          const h = 14 + luck(i * 2 + 5) * box.h * 0.16, jump = luck(i * 2 + 6) > 0.62 ? (luck(i + 60) - 0.5) * 150 * strength : 0
          ctx.drawImage(c, 0, y / k, c.width, h / k, dx + jump, y, f.w, h)
          y += h
        }
      }
    },
  },
  pixels: {
    setup: ({ canvas }) => ({ canvas }),
    draw(ctx, f) {
      const block = Math.max(1, f.props.size * (1 - f.ease(f.progress)))
      if (block < 2) return ctx.drawImage(f.picture, 0, 0, f.w, f.h)
      const w = Math.max(1, Math.ceil(f.w / block)), h = Math.max(1, Math.ceil(f.h / block)), c = f.setup.canvas(w, h), x = c.getContext('2d')
      x.drawImage(f.picture, 0, 0, f.w / block, f.h / block)
      ctx.globalAlpha = f.clamp(f.progress * 5)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(c, 0, 0, w * block, h * block)
    },
  },
  television: {
    context: 'webgl',
    draw(gl, f) {
      const { program, texture } = kept(gl), set = (name, ...v) => gl[`uniform${v.length}f`](gl.getUniformLocation(program, name), ...v)
      gl.useProgram(program)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f.picture)
      set('box', f.box.x / f.w, f.box.y / f.h, f.box.w / f.w / 2, f.box.h / f.h / 2)
      set('bulge', f.props.bulge * 0.3); set('lines', f.props.lines * 0.5); set('time', f.time); set('high', f.h)
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  },
}

// Programs for the graphics card are slow to make, so each canvas keeps its own. Nothing about the picture is kept.
const made = new WeakMap()
function kept(gl) {
  if (made.has(gl)) return made.get(gl)
  const part = (kind, text) => { const s = gl.createShader(kind); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s }
  const program = gl.createProgram(); gl.attachShader(program, part(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, part(gl.FRAGMENT_SHADER, TELEVISION)); gl.linkProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const p = gl.getAttribLocation(program, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0)
  const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture)
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR)
  const v = { program, texture }; made.set(gl, v); return v
}
