/** The sums of shared/fx.ts, done by the graphics card. */
import { work, type Fx, type Lut } from '../../shared/fx.ts'

const VERTEX = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`
const FRAGMENT = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
uniform sampler2D pic; uniform sampler3D lut; uniform vec2 size, from; uniform float bottom; uniform mat3 back; uniform bool bent, graded, table, keyed;
uniform float blocks, soft, amount, lutSize, lutAmount, vignette, grain; uniform vec3 key; uniform vec4 basic; uniform int seed;
out vec4 result;
float speck(ivec2 p) {
  int h = p.x * 374761393 + p.y * 668265263 + seed * 1274126177;
  h = (h ^ int(uint(h) >> 13)) * 1103515245; h ^= int(uint(h) >> 16);
  return float(uint(h)) / 4294967295.0;
}
vec2 hue(vec3 c) { return vec2(dot(c, vec3(-0.1146, -0.3854, 0.5)), dot(c, vec3(0.5, -0.4542, -0.0458))); }
void main() {
  vec2 at = vec2(gl_FragCoord.x, size.y - (gl_FragCoord.y - bottom)), s = at; vec4 c;
  if (blocks > 1.0) s = (floor(s / blocks) + 0.5) * blocks;
  if (bent) {
    vec3 q = back * vec3(s, 1.0); vec2 uv = q.xy / q.z / from, dx = dFdx(uv), dy = dFdy(uv);
    if (q.z <= 0.0) { result = vec4(0.0); return; }
    c = textureGrad(pic, uv, dx, dy);
    vec2 edge = clamp(0.5 + min(uv, 1.0 - uv) * from, 0.0, 1.0); c *= edge.x * edge.y;
  } else c = texelFetch(pic, ivec2(min(s, from - 1.0)), 0);
  if (c.a < 0.002) { result = vec4(0.0); return; }
  c.rgb /= c.a;
  if (keyed) {
    c.a *= clamp((distance(hue(c.rgb), hue(key)) - amount * 0.6) / max(0.001, soft * 0.6), 0.0, 1.0);
    if (key.g > key.r && key.g > key.b) c.g = min(c.g, max(c.r, c.b)); else if (key.b > key.r && key.b > key.g) c.b = min(c.b, max(c.r, c.g));
  }
  if (graded) {
    float k = basic.y >= 0.0 ? 1.0 + basic.y * 1.5 : 1.0 + basic.y, t = basic.w * 0.18;
    c.rgb = (c.rgb * exp2(basic.x / 2.2) * vec3(1.0 + t, 1.0, 1.0 - t) - 0.5) * k + 0.5;
    c.rgb = clamp(mix(vec3(dot(c.rgb, vec3(0.2126, 0.7152, 0.0722))), c.rgb, 1.0 + basic.z), 0.0, 1.0);
    if (table) c.rgb = mix(c.rgb, texture(lut, (c.rgb * (lutSize - 1.0) + 0.5) / lutSize).rgb, lutAmount);
    if (vignette > 0.0) c.rgb *= 1.0 - vignette * smoothstep(0.28, 0.75, length(at / size - 0.5));
    if (grain > 0.0) c.rgb += (speck(ivec2(at)) - 0.5) * grain * 0.32;
  }
  result = vec4(clamp(c.rgb, 0.0, 1.0) * c.a, c.a);
}`

type Machine = { c: OffscreenCanvas; gl: WebGL2RenderingContext; at: (name: string) => WebGLUniformLocation | null; pic: WebGLTexture; tables: Map<Lut, WebGLTexture> }
let machine: Machine | null | undefined
function start(): Machine | null {
  const c = new OffscreenCanvas(16, 16), gl = c.getContext('webgl2', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, powerPreference: 'high-performance' })
  if (!gl) return null
  const program = gl.createProgram()
  for (const [kind, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) { const s = gl.createShader(kind)!; gl.shaderSource(s, code); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.error(gl.getShaderInfoLog(s)); return null } gl.attachShader(program, s) }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program); gl.bindVertexArray(gl.createVertexArray()); gl.disable(gl.BLEND)
  const pic = gl.createTexture(), known = new Map<string, WebGLUniformLocation | null>()
  gl.bindTexture(gl.TEXTURE_2D, pic)
  for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
  const at = (n: string) => { if (!known.has(n)) known.set(n, gl.getUniformLocation(program, n)); return known.get(n)! }
  gl.uniform1i(at('pic'), 0); gl.uniform1i(at('lut'), 1)
  // The driver can take the card away at any time, for example after sleep.
  c.addEventListener('webglcontextlost', e => { e.preventDefault(); machine = undefined })
  return { c, gl, at, pic, tables: new Map() }
}
function table(m: Machine, l: Lut) {
  const { gl } = m, had = m.tables.get(l)
  gl.activeTexture(gl.TEXTURE1)
  if (had) gl.bindTexture(gl.TEXTURE_3D, had)
  else {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t)
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, l.size, l.size, l.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, l.data); m.tables.set(l, t)
  }
  gl.activeTexture(gl.TEXTURE0)
}

/** Which corner of the returned picture holds the result. It is good until the next call. */
export function fxDraw(src: CanvasRenderingContext2D, fx: Fx): { source: CanvasImageSource; x: number; y: number } {
  const m = machine === undefined ? machine = start() : machine, from = src.canvas as unknown as OffscreenCanvas
  if (!m) {
    const c = new OffscreenCanvas(fx.w, fx.h); c.getContext('2d')!.putImageData(new ImageData(work(src.getImageData(0, 0, from.width, from.height), fx), fx.w, fx.h), 0, 0)
    return { source: c, x: 0, y: 0 }
  }
  const { gl, c, at } = m
  // It only ever grows, because changing its size is slow.
  if (c.width < fx.w || c.height < fx.h) { c.width = Math.max(c.width, fx.w); c.height = Math.max(c.height, fx.h) }
  gl.viewport(0, 0, fx.w, fx.h); gl.scissor(0, 0, fx.w, fx.h); gl.enable(gl.SCISSOR_TEST)
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.pic); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, fx.back ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
  if (fx.back) gl.generateMipmap(gl.TEXTURE_2D)
  gl.uniform2f(at('size'), fx.w, fx.h); gl.uniform2f(at('from'), from.width, from.height); gl.uniform1f(at('bottom'), 0)
  gl.uniform1i(at('bent'), +!!fx.back); if (fx.back) gl.uniformMatrix3fv(at('back'), true, fx.back)
  gl.uniform1f(at('blocks'), fx.blocks); gl.uniform1i(at('seed'), fx.seed | 0)
  gl.uniform1i(at('keyed'), +!!fx.key); if (fx.key) { gl.uniform3f(at('key'), fx.key.r, fx.key.g, fx.key.b); gl.uniform1f(at('amount'), fx.key.amount); gl.uniform1f(at('soft'), fx.key.soft) }
  const g = fx.grade; gl.uniform1i(at('graded'), +!!g); gl.uniform1i(at('table'), +!!(g && fx.lut))
  if (g) { gl.uniform4f(at('basic'), g.exposure, g.contrast, g.saturation, g.temperature); gl.uniform1f(at('vignette'), g.vignette); gl.uniform1f(at('grain'), g.grain); if (fx.lut) { table(m, fx.lut); gl.uniform1f(at('lutSize'), fx.lut.size); gl.uniform1f(at('lutAmount'), g.lutAmount) } }
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  return { source: c, x: 0, y: c.height - fx.h }
}
