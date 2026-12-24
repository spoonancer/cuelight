/** Draws 3D scenes. Like everything else, a picture depends only on the project and the time, so exports match the preview. */
import * as T from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { Item3, LayerOf, Project } from '../../shared/schema.ts'
import type { Flat, Picture } from '../../shared/render.ts'
import { valueAt, type Pose } from '../../shared/motion.ts'

type Stage = LayerOf<'stage'>
type Thing = { group: T.Group; body: T.Object3D; mixer: T.AnimationMixer | null; tall: number; wide: number; texture: T.CanvasTexture | null; material: T.Material | null }
type Built = { key: string; scene: T.Scene; things: Map<string, Thing>; sun: T.DirectionalLight; trash: { dispose(): void }[] }
const rad = Math.PI / 180

/** Sky, ground, sun and how strong each is. The sun comes from `at`. */
const LIGHTS = {
  studio: { sky: '#ffffff', ground: '#b9c0cf', fill: 1.1, sun: '#ffffff', power: 2.4, at: [4, 7, 5], around: 0.55, extra: [] },
  sunset: { sky: '#8c7bd0', ground: '#ff9d6b', fill: 0.9, sun: '#ffb066', power: 3.2, at: [7, 2.6, 3], around: 0.25, extra: [] },
  night: { sky: '#35508f', ground: '#0c1020', fill: 0.7, sun: '#a9c4ff', power: 1.3, at: [-4, 7, 3], around: 0.1, extra: [] },
  neon: { sky: '#3a1f66', ground: '#0a1030', fill: 0.7, sun: '#ffffff', power: 0.5, at: [1, 7, 4], around: 0.15, extra: [['#ff3fa4', -4, 2.4, 2.5], ['#22d8ff', 4, 2, 2.5]] },
  flat: { sky: '#ffffff', ground: '#ffffff', fill: 3, sun: '#ffffff', power: 0, at: [0, 5, 1], around: 0, extra: [] },
} as const satisfies Record<Stage['light'], { sky: string; ground: string; fill: number; sun: string; power: number; at: readonly number[]; around: number; extra: readonly (readonly [string, number, number, number])[] }>

export class Scenes {
  #url: (assetId: string) => string
  #redraw: () => void
  #models = new Map<string, { gltf: GLTF | null; job: Promise<void> }>()
  #built = new Map<string, Built>()
  #gl: T.WebGLRenderer | null = null
  #broken = false
  #room: T.Texture | null = null
  #steps: T.DataTexture | null = null
  #small: OffscreenCanvas | null = null
  #clear = new T.Color(0)
  constructor(url: (assetId: string) => string, redraw: () => void) { this.#url = url; this.#redraw = redraw }

  #model(id: string) {
    let m = this.#models.get(id)
    if (!m) {
      const mine: { gltf: GLTF | null; job: Promise<void> } = { gltf: null, job: Promise.resolve() }
      mine.job = fetch(this.#url(id)).then(r => { if (!r.ok) throw new Error('not found'); return r.arrayBuffer() }).then(b => new GLTFLoader().parseAsync(b, '')).then(g => { mine.gltf = g; this.#redraw() }).catch(e => { console.error(`A 3D model could not be read: ${(e as Error).message}`) })
      this.#models.set(id, m = mine)
    }
    return m
  }
  /** Waits for every model, so the first frame of an export has them. */
  async ready(p: Project) { await Promise.all(p.layers.flatMap(l => l.type === 'stage' ? l.items.flatMap(i => i.kind === 'model' && i.assetId ? [this.#model(i.assetId).job] : []) : [])) }

  #start() {
    if (this.#gl || this.#broken) return this.#gl
    try {
      const canvas = new OffscreenCanvas(16, 16), gl = new T.WebGLRenderer({ canvas: canvas as unknown as HTMLCanvasElement, alpha: true, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' })
      gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap; gl.setPixelRatio(1)
      canvas.addEventListener('webglcontextrestored', () => this.#redraw())
      const maker = new T.PMREMGenerator(gl); this.#room = maker.fromScene(new RoomEnvironment(), 0.04).texture; maker.dispose()
      this.#steps = new T.DataTexture(new Uint8Array([110, 110, 110, 255, 190, 190, 190, 255, 255, 255, 255, 255]), 3, 1); this.#steps.minFilter = this.#steps.magFilter = T.NearestFilter; this.#steps.needsUpdate = true
      return this.#gl = gl
    } catch (e) { this.#broken = true; console.error(e); return null }
  }

  #surface(l: Stage, i: Item3, map: T.Texture | null): T.Material {
    const color = new T.Color(i.color.slice(0, 7)), common = { color: map ? new T.Color('#ffffff') : color, map, transparent: !!map || i.color.length > 7, opacity: i.color.length > 7 ? parseInt(i.color.slice(7), 16) / 255 : 1, side: i.kind === 'plane' ? T.DoubleSide : T.FrontSide, emissive: color, emissiveIntensity: i.glow }
    if (l.shading === 'toon') return new T.MeshToonMaterial({ ...common, gradientMap: this.#steps })
    return new T.MeshStandardMaterial({ ...common, metalness: i.metal, roughness: i.rough, flatShading: l.shading === 'retro' })
  }
  /** An outline is the same shape again, a little larger, seen from the inside. */
  #outline(mesh: T.Mesh, scale: number, trash: Built['trash']) {
    const m = new T.MeshBasicMaterial({ color: '#14182a', side: T.BackSide })
    m.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed += normalize(normal) * ${(0.022 / scale).toFixed(6)};`) }
    m.customProgramCacheKey = () => `outline ${scale.toFixed(5)}`
    const o = mesh instanceof T.SkinnedMesh ? new T.SkinnedMesh(mesh.geometry, m) : new T.Mesh(mesh.geometry, m)
    if (o instanceof T.SkinnedMesh && mesh instanceof T.SkinnedMesh) o.bind(mesh.skeleton, mesh.bindMatrix)
    o.name = 'outline'; trash.push(m); return o
  }
  #make(l: Stage, i: Item3, picture: (id: string) => Picture | null, trash: Built['trash']): Thing | null {
    const group = new T.Group(), body = new T.Group(); group.add(body)
    let map: T.CanvasTexture | null = null, mixer: T.AnimationMixer | null = null, tall = 1, wide = 1
    if (i.kind === 'model') {
      const g = i.assetId ? this.#model(i.assetId).gltf : null
      if (!g) return null
      const copy = clone(g.scene), size = new T.Box3().setFromObject(copy, true), mid = size.getCenter(new T.Vector3()), s = size.getSize(new T.Vector3())
      // Everything is measured from the middle, at a height of one.
      const k = 1 / Math.max(1e-6, s.y || Math.max(s.x, s.z)), hold = new T.Group(); hold.scale.setScalar(k); hold.position.copy(mid).multiplyScalar(-k); hold.add(copy); body.add(hold); wide = s.x * k
      const outlines: [T.Mesh, T.Mesh][] = []
      copy.traverse(o => {
        if (!(o instanceof T.Mesh)) return
        o.castShadow = o.receiveShadow = true; o.frustumCulled = false
        if (l.shading === 'real') return
        const next = (Array.isArray(o.material) ? o.material : [o.material]).map(m => {
          const was = m as T.MeshStandardMaterial, same = { color: was.color ?? new T.Color('#ffffff'), map: was.map ?? null, transparent: was.transparent, opacity: was.opacity, alphaTest: was.alphaTest, side: was.side, vertexColors: was.vertexColors }
          const made = l.shading === 'toon' ? new T.MeshToonMaterial({ ...same, gradientMap: this.#steps }) : new T.MeshLambertMaterial({ ...same, flatShading: true })
          trash.push(made); return made
        })
        o.material = Array.isArray(o.material) ? next : next[0]
        if (l.shading === 'toon') outlines.push([o, this.#outline(o, k * o.getWorldScale(new T.Vector3()).y || k, trash)])
      })
      for (const [o, line] of outlines) { line.position.copy(o.position); line.quaternion.copy(o.quaternion); line.scale.copy(o.scale); o.parent!.add(line) }
      const clip = i.clip === 'none' ? null : g.animations.find(a => a.name === i.clip) ?? (i.clip ? null : g.animations[0])
      if (clip) { mixer = new T.AnimationMixer(copy); mixer.clipAction(clip).play() }
      return { group, body, mixer, tall, wide, texture: null, material: null }
    }
    if (i.kind === 'layer') { const c = new OffscreenCanvas(2, 2); map = new T.CanvasTexture(c as unknown as HTMLCanvasElement) }
    else if (i.assetId) {
      const pic = picture(i.assetId)
      if (pic) { const k = Math.min(1, 2048 / Math.max(pic.width, pic.height)), c = new OffscreenCanvas(Math.max(1, Math.round(pic.width * k)), Math.max(1, Math.round(pic.height * k))); c.getContext('2d')!.drawImage(pic.source, 0, 0, c.width, c.height); map = new T.CanvasTexture(c as unknown as HTMLCanvasElement); if (i.kind === 'plane') wide = pic.width / pic.height }
    }
    if (map) { map.colorSpace = T.SRGBColorSpace; map.anisotropy = 8; trash.push(map) }
    const shape = { box: () => new T.BoxGeometry(1, 1, 1), sphere: () => new T.SphereGeometry(0.5, l.shading === 'retro' ? 10 : 48, l.shading === 'retro' ? 7 : 32), cylinder: () => new T.CylinderGeometry(0.5, 0.5, 1, l.shading === 'retro' ? 9 : 48), cone: () => new T.ConeGeometry(0.5, 1, l.shading === 'retro' ? 9 : 48), torus: () => new T.TorusGeometry(0.37, 0.13, l.shading === 'retro' ? 6 : 24, l.shading === 'retro' ? 12 : 64), plane: () => new T.PlaneGeometry(1, 1), layer: () => new T.PlaneGeometry(1, 1) }[i.kind]()
    // A flat layer keeps its own colors, whatever the light.
    const material = i.kind === 'layer' ? new T.MeshBasicMaterial({ map, transparent: true, side: T.DoubleSide, toneMapped: false, alphaTest: 0.01 }) : this.#surface(l, i, map), mesh = new T.Mesh(shape, material)
    mesh.castShadow = true; mesh.receiveShadow = i.kind !== 'layer'; body.add(mesh); trash.push(shape, material)
    if (l.shading === 'toon' && i.kind !== 'layer' && i.kind !== 'plane') body.add(this.#outline(mesh, i.size, trash))
    return { group, body, mixer: null, tall, wide, texture: i.kind === 'layer' ? map : null, material }
  }
  /** Lets go of scenes that are gone. */
  tidy(ids: Set<string>) { for (const [id, b] of this.#built) if (!ids.has(id)) { b.trash.forEach(x => x.dispose()); this.#built.delete(id) } }
  #scene(l: Stage, picture: (id: string) => Picture | null): Built {
    // Whatever can move is left out, so moving something never builds the scene again.
    const key = JSON.stringify([l.shading, l.light, l.floor, l.background, l.items.map(i => [i.id, i.kind, i.assetId, i.color, i.metal, i.rough, i.glow, i.clip, l.shading === 'toon' ? i.size : 0, i.kind === 'model' ? !!this.#models.get(i.assetId)?.gltf : i.assetId ? !!picture(i.assetId) : 0])]), had = this.#built.get(l.id)
    if (had?.key === key) return had
    had?.trash.forEach(x => x.dispose())
    const scene = new T.Scene(), trash: Built['trash'] = [], things = new Map<string, Thing>(), look = LIGHTS[l.light], drawn = l.shading === 'toon'
    if (!/^transparent$/i.test(l.background) && l.background.length <= 7) scene.background = new T.Color(l.background)
    if (l.shading === 'real' && look.around) { scene.environment = this.#room; scene.environmentIntensity = look.around }
    scene.add(new T.HemisphereLight(look.sky, look.ground, look.fill * (drawn ? 1.2 : 1)))
    const sun = new T.DirectionalLight(look.sun, look.power); sun.position.set(look.at[0], look.at[1], look.at[2]).multiplyScalar(2); sun.castShadow = look.power > 0
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; sun.shadow.radius = 4; scene.add(sun, sun.target); trash.push(sun)
    for (const [color, x, y, z] of look.extra) { const p = new T.PointLight(color, 60, 0, 2); p.position.set(x, y, z); scene.add(p) }
    if (l.floor && look.power) { const g = new T.PlaneGeometry(400, 400), m = new T.ShadowMaterial({ opacity: 0.32 }), floor = new T.Mesh(g, m); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor); trash.push(g, m) }
    for (const i of l.items) { const t = this.#make(l, i, picture, trash); if (t) { things.set(i.id, t); scene.add(t.group) } }
    const b = { key, scene, things, sun, trash }; this.#built.set(l.id, b); return b
  }

  draw(l: Stage, o: Pose, turn: { orbit: number; tilt: number }, w: number, h: number, flat: (id: string) => Flat | null, picture: (id: string) => Picture | null): Picture | null {
    const gl = this.#start()
    if (!gl || gl.getContext().isContextLost()) return null
    const b = this.#scene(l, picture), t = o.time, camera = new T.PerspectiveCamera(l.fov, w / h, 0.05, 2000)
    const of = <M extends { at: number; duration: number; ease: Stage['moves'][number]['ease'] }>(moves: M[], key: keyof M, start: number) => valueAt(start, moves.filter(m => m[key] !== undefined).map(m => ({ at: m.at, duration: m.duration, ease: m.ease, to: m[key] as number })).sort((x, y) => x.at - y.at), t)
    const orbit = (of(l.moves, 'orbit', l.orbit) + turn.orbit) * rad, tilt = Math.min(89, Math.max(-89, of(l.moves, 'tilt', l.tilt) + turn.tilt)) * rad, far = Math.max(0.1, of(l.moves, 'distance', l.distance)), at = new T.Vector3(of(l.moves, 'lookX', l.lookX), of(l.moves, 'lookY', l.lookY), of(l.moves, 'lookZ', l.lookZ))
    camera.fov = of(l.moves, 'fov', l.fov); camera.updateProjectionMatrix()
    camera.position.set(Math.sin(orbit) * Math.cos(tilt), Math.sin(tilt), Math.cos(orbit) * Math.cos(tilt)).multiplyScalar(far).add(at); camera.lookAt(at); camera.updateMatrixWorld()
    for (const i of l.items) {
      const x = b.things.get(i.id)
      if (!x) continue
      const size = of(i.moves, 'size', i.size)
      let wide = i.width || size, shown = true
      if (i.kind === 'layer') {
        const f = i.layer ? flat(i.layer) : null
        shown = !!f
        if (f && x.texture) {
          const c = f.canvas.canvas as HTMLCanvasElement, was = x.texture.image as { width: number; height: number }
          if (was.width !== c.width || was.height !== c.height) x.texture.dispose()
          x.texture.image = c; x.texture.needsUpdate = true; wide = size * f.w / f.h
        }
      } else if (i.kind === 'model') wide = size
      else if (i.kind === 'plane' && !i.width) wide = size * x.wide
      x.group.visible = shown
      x.group.position.set(of(i.moves, 'x', i.x), of(i.moves, 'y', i.y) + size / 2 + (i.float ? i.float * 0.12 * (1 + Math.sin(t * 1.7)) : 0), of(i.moves, 'z', i.z))
      if (i.billboard) x.group.quaternion.copy(camera.quaternion); else x.group.rotation.set(of(i.moves, 'rx', i.rx) * rad, (of(i.moves, 'ry', i.ry) + i.spin * t) * rad, of(i.moves, 'rz', i.rz) * rad)
      x.body.scale.set(wide, size, i.kind === 'plane' || i.kind === 'layer' ? 1 : i.kind === 'torus' ? size : wide)
      x.mixer?.setTime(Math.max(0, t))
    }
    // Shadows only need to be sharp where the camera looks.
    const reach = Math.min(60, Math.max(4, far * 1.2)), s = b.sun.shadow.camera
    b.sun.target.position.copy(at); b.sun.position.set(...LIGHTS[l.light].at as unknown as [number, number, number]).normalize().multiplyScalar(reach * 2).add(at)
    s.left = s.bottom = -reach; s.right = s.top = reach; s.near = 0.1; s.far = reach * 5; s.updateProjectionMatrix()
    // Retro games drew few, large pixels.
    const tiny = l.shading === 'retro' ? Math.min(1, 240 / h) : 1, W = Math.max(2, Math.round(w * tiny)), H = Math.max(2, Math.round(h * tiny)), canvas = gl.domElement as unknown as OffscreenCanvas
    if (canvas.width !== W || canvas.height !== H) gl.setSize(W, H, false)
    gl.toneMapping = l.shading === 'real' ? T.ACESFilmicToneMapping : T.NoToneMapping; gl.toneMappingExposure = 1.05
    gl.setClearColor(this.#clear, 0); gl.render(b.scene, camera)
    if (tiny === 1) return { source: canvas, width: W, height: H }
    if (this.#small?.width !== w || this.#small.height !== h) this.#small = new OffscreenCanvas(w, h)
    const c = this.#small.getContext('2d')!; c.clearRect(0, 0, w, h); c.imageSmoothingEnabled = false; c.drawImage(canvas, 0, 0, w, h)
    return { source: this.#small, width: w, height: h }
  }
}
