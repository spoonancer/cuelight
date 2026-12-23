/** Checks a .glb file before it joins a project, and tells what is in it. */
type Gltf = { asset?: { version?: string }; extensionsRequired?: string[]; animations?: { name?: string }[]; meshes?: unknown[]; buffers?: { uri?: string }[]; images?: { uri?: string }[] }
const PACKED: Record<string, string> = { KHR_draco_mesh_compression: 'Draco', EXT_meshopt_compression: 'Meshopt', KHR_texture_basisu: 'Basis' }
export function readModel(data: Buffer): { clips: string[] } {
  if (data.length < 20 || data.toString('latin1', 0, 4) !== 'glTF' || data.readUInt32LE(4) !== 2) throw new Error('This is not a .glb model that can be read.')
  const long = data.readUInt32LE(12)
  if (data.toString('latin1', 16, 20) !== 'JSON' || 20 + long > data.length) throw new Error('This .glb file is damaged.')
  let g: Gltf
  try { g = JSON.parse(data.toString('utf8', 20, 20 + long)) as Gltf } catch { throw new Error('This .glb file is damaged.') }
  const packed = g.extensionsRequired?.find(e => PACKED[e])
  if (packed) throw new Error(`This model is packed with ${PACKED[packed]}. Export it again without compression.`)
  // Everything has to be inside the file, so a project never reaches out to the internet.
  if ([...g.buffers ?? [], ...g.images ?? []].some(x => x.uri && !x.uri.startsWith('data:'))) throw new Error('This model needs other files. Export it as one .glb file.')
  if (!g.meshes?.length) throw new Error('There is nothing to see in this model.')
  return { clips: (g.animations ?? []).map((a, i) => a.name || `Animation ${i + 1}`) }
}
