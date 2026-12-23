/** The graphics card drawing this window, by its everyday name, and whether it is a real one. */
export function graphics(): { name: string; real: boolean } {
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2', { powerPreference: 'high-performance' }), info = gl?.getExtension('WEBGL_debug_renderer_info')
    if (!gl || !info) return { name: '', real: false }
    const full = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return { name: cardName(full), real: !/swiftshader|basic render|llvmpipe|software/i.test(full) }
  } catch { return { name: '', real: false } }
}
/** "ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Ti (0x00002208) Direct3D11 vs_5_0 ps_5_0, D3D11)" is a lot to read. */
export function cardName(full: string) {
  const inner = /^ANGLE \((.*)\)$/.exec(full)?.[1] ?? full, part = inner.split(', ')[1] ?? inner
  return part.replace(/^ANGLE Metal Renderer: /, '').replace(/ \(0x[\da-f]+\).*$/i, '').replace(/ (Direct3D|OpenGL|Vulkan).*$/, '').trim()
}
