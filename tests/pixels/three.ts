/**
 * The browser half of the 3D pixel check (docs/agents/plans/N9_3D_2026-12-18.md §2): reference
 * scenes drawn by the app's own `ThreeRenderer` (the classic WebGLRenderer: MSAA, PCF shadows, sRGB
 * out) through `renderToCanvas`, as Render 3D draws by default, built from the objects and settings
 * the 3D nodes use (`createMaterial`, `createDirectionalLight`, Scene 3D's lights). Not part of the
 * app or of `vitest`: it needs a real GPU.
 *
 * 1. `node tests/pixels/receiver.mjs native/pixels/three` (port 5298; writes what the page posts)
 * 2. `npm run dev`, open the app, and in its console:
 *    `(await import('/tests/pixels/three.ts')).run()` (`run(undefined, ['glow'])` for some cases)
 * 3. `cd native && LATCH_PIXELS3D=$PWD/pixels/three cargo test -p latch-gfx --features gpu --test pixels3d`
 *
 * Each case `<name>` gets `<name>.rgba` (the texture Render 3D hands on: RGBA8, rows bottom first) and
 * `<name>.json`: `{ size, toneMapping, exposure, scene, camera, env, fx, depth }`, the scene and the camera as
 * the vector files describe them (tests/helpers/threeDescribe.ts, numbers tagged as `encodeValue`
 * tags them), after the draw set the camera's aspect, and Environment 3D's controls when the case
 * lights the scene with one (applied as the node applies them: the app's `EnvironmentState`). A
 * native host loads them into its store, applies the environment through its own, and draws them
 * (through its post effects when `fx`, Render 3D's controls for them, is set; its depth's picture
 * instead when `depth`, its Depth Range, is);
 * `tests/pixels3d.rs` in latch-gfx compares.
 */
import * as THREE from 'three'
import { MToonMaterial, MToonMaterialOutlineWidthMode, type MToonMaterialParameters } from '@pixiv/three-vrm'
import { getThreeRenderer } from '@/services/visual/ThreeRenderer'
import { EnvironmentState, readEnv } from '@latch/engine-ts/services/visual/environment'
import { DepthPicture } from '@/services/visual/depthPicture'
import { PostFx, readPostFx } from '@/services/visual/postfx'
import { binaryFbx } from '../helpers/fbx'
import { fbx, OBJ, usdz } from '../helpers/modelFiles'
import { ThreeIds, describeThree } from '../helpers/threeDescribe'

const WIDTH = 320
const HEIGHT = 240

/** A number as `encodeValue` writes it; anything else as it is. */
function enc(v: unknown): unknown {
  if (v === undefined) return { $undef: true }
  if (typeof v !== 'number') return v
  if (Number.isNaN(v)) return { $num: 'NaN' }
  if (v === Infinity) return { $num: 'Infinity' }
  if (v === -Infinity) return { $num: '-Infinity' }
  if (Object.is(v, -0)) return { $num: '-0' }
  return v
}

interface Case {
  scene: THREE.Scene
  camera: THREE.Camera
  toneMapping?: THREE.ToneMapping
  exposure?: number
  /** Environment 3D's controls, applied to the scene before the draw. */
  env?: Record<string, unknown>
  /** Render 3D's controls for its post effects: the draw goes through the app's `PostFx`. */
  fx?: Record<string, unknown>
  /** Render 3D's Depth Range: what is checked is the depth's picture. */
  depth?: number
  /** The scene's standard material glows in each copy's colour (Instances 3D's shader patch), which
   * the native store marks `instanceGlow`. */
  glow?: boolean
  /** A picture on a wire that the scene's `CanvasTexture`s show (as `convertToThreeTexture` makes one from a
   * render read back into a canvas): written as `<name>.picture.rgba`, rows bottom first, and described as the
   * renderer's texture `px-<name>`, which the native check uploads before drawing. */
  picture?: HTMLCanvasElement
  /** Drawn a few times first, with pauses, for a scene that settles over draws (Spark's sort). */
  settle?: boolean
  /** An HDRI Environment 3D loads (its `hdriUrl` this file as a `data:` URL): written as
   * `<name>.hdr`, which the native check's fetch answers with. */
  hdr?: Uint8Array
}

/** A Radiance file (flat RGBE, not run-length coded): `w` × `h`, each texel's linear colour from
 * `at(u, v)`, rows top first as the format keeps them (v = 1 at the top). */
function rgbeFile(w: number, h: number, at: (u: number, v: number) => [number, number, number]): Uint8Array {
  const head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`)
  const out = new Uint8Array(head.length + w * h * 4)
  out.set(head)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = at((x + 0.5) / w, 1 - (y + 0.5) / h)
      const m = Math.max(...c)
      const o = head.length + (y * w + x) * 4
      if (m < 1e-32) continue
      const e = Math.floor(Math.log2(m)) + 1
      const f = 256 / 2 ** e
      out.set([...c.map((v) => Math.min(255, Math.floor(v * f))), e + 128], o)
    }
  }
  return out
}

const r = () => getThreeRenderer()

/** An orthographic camera as Camera 3D makes one, `size` high from its middle. */
function flat(at: [number, number, number], look: [number, number, number], size: number) {
  const c = new THREE.OrthographicCamera(-size, size, size, -size, 0.1, 60)
  c.userData.orthoSize = size
  c.position.set(...at)
  c.lookAt(...look)
  return c
}

/** A corner with things standing in it: what occludes, and what mustn't (a line, a hidden box and its
 * shown child, a sheet seen from behind). */
function corner(): THREE.Scene {
  const scene = scene3d('#203040', true)
  const wall = material({ color: 0xd8d2c8, roughness: 0.9 })
  const floor = mesh(new THREE.BoxGeometry(6, 0.2, 6), wall, [0, -0.1, 0])
  const back = mesh(new THREE.BoxGeometry(6, 4, 0.2), wall, [0, 1.9, -1.6])
  const side = mesh(new THREE.BoxGeometry(0.2, 4, 6), wall, [-1.9, 1.9, 0])
  const box = mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), material({ color: 0xc8643c }), [-1.1, 0.45, -0.8])
  box.rotation.y = 0.3
  const ball = mesh(new THREE.SphereGeometry(0.5, 48, 24), material({ color: 0x3c8cc8 }), [0.2, 0.5, -0.6])
  const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.12, 0.8, 24), material({ color: 0x9ac83c }), 3)
  for (let i = 0; i < 3; i++) posts.setMatrixAt(i, new THREE.Matrix4().makeTranslation(1 + i * 0.32, 0.4, -0.9 + i * 0.4))
  posts.castShadow = posts.receiveShadow = true
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1.5, 0.05, 0.8), new THREE.Vector3(1.5, 0.05, 0.8)]), new THREE.LineBasicMaterial({ color: 0xffffff }))
  const hidden = mesh(new THREE.BoxGeometry(1, 1, 1), wall, [0.5, 0.5, 0.6])
  hidden.visible = false
  hidden.add(mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), wall))
  const sheet = mesh(new THREE.PlaneGeometry(0.8, 0.8), material({ color: 0xc83c8c, side: 'double' }), [0.1, 0.4, 0.5])
  sheet.rotation.y = Math.PI + 0.5
  scene.add(floor, back, side, box, ball, posts, line, hidden, sheet, new THREE.AmbientLight(0xffffff, 1.6), r().createDirectionalLight(0xffffff, 1.2, [3, 5, 4], false))
  return scene
}

/** A Scene 3D's scene: its background, and its two lights when nothing wired lights it. */
function scene3d(background: string | null, lit: boolean): THREE.Scene {
  const scene = new THREE.Scene()
  if (background !== null) scene.background = new THREE.Color(background)
  const ambient = new THREE.AmbientLight(0xffffff, 0.6)
  const directional = new THREE.DirectionalLight(0xffffff, 0.8)
  directional.position.set(5, 10, 7)
  ambient.visible = directional.visible = !lit
  scene.add(ambient, directional)
  return scene
}

function camera(at: [number, number, number], look: [number, number, number] = [0, 0, 0], fov = 50) {
  const c = new THREE.PerspectiveCamera(fov, 1, 0.1, 1000)
  c.position.set(...at)
  c.lookAt(...look)
  return c
}

/** A primitive's mesh as the 3D primitives make it: shadows both ways. */
function mesh(g: THREE.BufferGeometry, m: THREE.Material, at: [number, number, number] = [0, 0, 0]) {
  const o = new THREE.Mesh(g, m)
  o.position.set(...at)
  o.castShadow = o.receiveShadow = true
  return o
}

/** A picture for a toon material's maps: warm and cool quarters, soft bands across them. */
function toonPicture(): { picture: HTMLCanvasElement; map: (colorSpace: string, set?: (t: THREE.Texture) => void) => THREE.Texture } {
  const picture = document.createElement('canvas')
  picture.width = picture.height = 64
  const g = picture.getContext('2d')!
  const fills: [string, number, number][] = [['#e8a090', 0, 0], ['#90e8b0', 32, 0], ['#90a8f0', 0, 32], ['#f0e0a0', 32, 32]]
  for (const [fill, x, y] of fills) {
    g.fillStyle = fill
    g.fillRect(x, y, 32, 32)
  }
  const bands = g.createLinearGradient(0, 0, 0, 64)
  for (let i = 0; i <= 8; i++) bands.addColorStop(i / 8, i % 2 ? 'rgba(20,20,60,0.5)' : 'rgba(255,255,255,0.3)')
  g.fillStyle = bands
  g.fillRect(0, 0, 64, 64)
  // As a glTF's texture: a decoded picture, rows top first, repeating.
  const map = (colorSpace: string, set?: (t: THREE.Texture) => void) => {
    const t = new THREE.Texture(picture)
    t.flipY = false
    t.colorSpace = colorSpace
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    set?.(t)
    t.needsUpdate = true
    return t
  }
  return { picture, map }
}

/** A geometry of its arrays, as a glTF's is (not a SphereGeometry, which a native host builds from its parameters). */
const arrays = (g: THREE.BufferGeometry) => new THREE.BufferGeometry().copy(g)

/** A VRM's toon material as three-vrm's loader makes one, a moment into its animation. */
function toon(o: MToonMaterialParameters): MToonMaterial {
  const m = new MToonMaterial(o)
  m.update(0.5)
  return m
}

/** A toon mesh with its outline, as three-vrm's loader sets one up: the surface and the outline each a
 * group of the whole geometry. */
function outlined<T extends THREE.Mesh>(o: T, surface: MToonMaterial): T {
  const outline = surface.clone() as MToonMaterial
  outline.isOutline = true
  outline.side = THREE.BackSide
  outline.update(0)
  o.material = [surface, outline]
  const g = o.geometry
  const n = g.index!.count
  g.clearGroups()
  g.addGroup(0, n, 0)
  g.addGroup(0, n, 1)
  return o
}

type Mat = Parameters<ReturnType<typeof r>['createMaterial']>[0]
const material = (o: Mat) => r().createMaterial(o)

/** three.quarks, loaded by `run` for the particle case. */
let Q: typeof import('three.quarks') | null = null
type SplatMesh = import('@sparkjsdev/spark').SplatMesh
/** Spark, the galaxy sample and `shinySplats` read by it, loaded by `run` for the splat cases. */
let SPARK: { lib: typeof import('@sparkjsdev/spark'); galaxy: SplatMesh; shiny: SplatMesh } | null = null

/**
 * A training run's PLY with every degree of spherical harmonics: a ball of 800 splats, each a flat disc facing out,
 * its colour changing with where it is seen from.
 */
function shinySplats(): Uint8Array {
  const rest = Array.from({ length: 45 }, (_, i) => `f_rest_${i}`)
  const names = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', ...rest, 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3']
  const count = 800
  const head = `ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${names.map((n) => `property float ${n}\n`).join('')}end_header\n`
  const values = new Float32Array(count * names.length)
  const out = new THREE.Vector3()
  const turn = new THREE.Quaternion()
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * (i + 0.5)) / count
    const around = i * Math.PI * (3 - Math.sqrt(5))
    out.set(Math.cos(around) * Math.sqrt(1 - y * y), y, Math.sin(around) * Math.sqrt(1 - y * y))
    turn.setFromUnitVectors(new THREE.Vector3(0, 0, 1), out)
    const sh = rest.map((_, k) => Math.sin(k * 1.7 + out.x * 3 + out.y * 2) * (k % 15 < 3 ? 0.5 : k % 15 < 8 ? 0.35 : 0.25))
    values.set([out.x, out.y, out.z, out.x * 0.8, out.y * 0.8, out.z * 0.8, ...sh, 3, -2.6, -2.6, -5, turn.w, turn.x, turn.y, turn.z], i * names.length)
  }
  const start = new TextEncoder().encode(head)
  const file = new Uint8Array(start.length + values.byteLength)
  file.set(start)
  file.set(new Uint8Array(values.buffer), start.length)
  return file
}

/** A splat object's spherical harmonics as the native store keeps them (`buffers.sh`, a signed byte a number, and
 * `buffers.shMax`), unpacked from the words Spark's shader reads: 7, 8 and 6 bits a number. */
function harmonics(m: SplatMesh): Record<string, unknown> {
  const { extra, splatEncoding: e } = m.packedSplats!
  const words = [extra.sh1, extra.sh2, extra.sh3] as (Uint32Array | undefined)[]
  const bands = [[2, 9, 7], [4, 15, 8], [4, 21, 6]].flatMap(([each, n, bits], band) => {
    const from = words[band]
    if (!from) return []
    const bytes: number[] = []
    for (let i = 0; i < m.packedSplats!.numSplats; i++) {
      const all = Array.from(from.subarray(i * each, (i + 1) * each)).reduceRight((sum, w) => (sum << 32n) | BigInt(w), 0n)
      for (let k = 0; k < n; k++) bytes.push(Number(BigInt.asUintN(8, BigInt.asIntN(bits, all >> BigInt(k * bits)))))
    }
    return [{ $bytes: bytes }]
  })
  return bands.length ? { sh: bands, shMax: [e?.sh1Max ?? 1, e?.sh2Max ?? 1, e?.sh3Max ?? 1] } : {}
}

/** `mesh` drawn by Spark's SparkRenderer (its defaults, as the app makes it), its splats sorted once the draws settle. */
function splatScene(lib: typeof import('@sparkjsdev/spark'), mesh: SplatMesh, at: THREE.Camera): Case {
  const scene = scene3d('#05050a', false)
  scene.add(mesh)
  const spark = new lib.SparkRenderer({ renderer: r().getRenderer() })
  spark.name = 'spark-renderer'
  scene.add(spark)
  return { scene, camera: at, settle: true }
}

const CASES: Record<string, () => Case> = {
  // Scene 3D's own lights, a standard box: the plainest flow.
  'default-lights': () => {
    const scene = scene3d('#202028', false)
    scene.add(mesh(new THREE.BoxGeometry(1, 1, 1), material({ type: 'standard', color: 0x4488ff })))
    return { scene, camera: camera([2, 1.5, 3]) }
  },
  // Spinning Torus 3D's look: a physical torus under an ambient and a sun that casts no shadow.
  torus: () => {
    const scene = scene3d('#0a0a12', true)
    const t = mesh(
      new THREE.TorusGeometry(0.9, 0.32, 32, 160),
      material({ type: 'physical', color: 0xff4d7d, roughness: 0.25, metalness: 0.6, emissive: 0x3a0a1f })
    )
    t.rotation.set(0.4, 0.7, 0)
    scene.add(t, new THREE.AmbientLight(0xffffff, 0.4))
    scene.add(r().createDirectionalLight(0xffffff, 1.5, [3, 4, 5], false))
    return { scene, camera: camera([0, 1, 4]) }
  },
  // A sun's shadow (Directional Light 3D's: 1024², ±10, PCF) from a sphere and a box onto a plane.
  shadows: () => {
    const scene = scene3d('#101018', true)
    const floor = mesh(new THREE.PlaneGeometry(8, 8), material({ type: 'standard', color: 0x808080 }))
    floor.rotation.x = -Math.PI / 2
    scene.add(floor)
    scene.add(mesh(new THREE.SphereGeometry(0.6, 32, 16), material({ type: 'standard', color: 0xff6040, roughness: 0.3, metalness: 0.2 }), [0, 0.8, 0]))
    scene.add(mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), material({ type: 'standard', color: 0x40c0ff }), [1.4, 0.4, -0.6]))
    scene.add(new THREE.AmbientLight(0xffffff, 0.3), r().createDirectionalLight(0xffffff, 2, [3, 6, 2], true))
    return { scene, camera: camera([4, 3, 5], [0, 0.5, 0], 45) }
  },
  // A group turned and scaled, its children each another primitive and material, a point light.
  group: () => {
    const scene = scene3d('#000000', true)
    const g = new THREE.Group()
    g.add(mesh(new THREE.SphereGeometry(0.5, 32, 16), material({ type: 'phong', color: 0xffcc33 }), [-1.2, 0, 0]))
    g.add(mesh(new THREE.CylinderGeometry(0.3, 0.5, 1, 24, 1), material({ type: 'basic', color: 0x33ff99 }), [0, 0, 0]))
    const facets = new THREE.MeshStandardMaterial({ color: 0xcc66ff, flatShading: true })
    g.add(mesh(new THREE.OctahedronGeometry(0.5, 0), facets, [1.2, 0, 0]))
    g.rotation.set(0.3, -0.5, 0.1)
    g.scale.set(1.2, 1, 1)
    const p = new THREE.PointLight(0xffffff, 8)
    p.position.set(0, 2, 2)
    scene.add(g, p, new THREE.AmbientLight(0x404060, 0.5))
    return { scene, camera: camera([0, 1, 4]) }
  },
  // ACES at 1.3 (Render 3D's Tone Mapping), over black, which every tone mapping leaves black.
  aces: () => {
    const c = CASES.torus()
    ;(c.scene.background as THREE.Color).set('#000000')
    return { ...c, toneMapping: THREE.ACESFilmicToneMapping, exposure: 1.3 }
  },
  // Render 3D's other two tone mappings, over a coloured background, which WebGL doesn't tone map.
  agx: () => ({ ...CASES.torus(), toneMapping: THREE.AgXToneMapping, exposure: 1.6 }),
  neutral: () => ({ ...CASES.torus(), toneMapping: THREE.NeutralToneMapping, exposure: 1.6 }),
  // Environment 3D's room (three's RoomEnvironment through the PMREM), its blurred background, a
  // mirror-like ball and a rough one.
  room: () => {
    const scene = scene3d('#000000', true)
    scene.add(mesh(new THREE.SphereGeometry(0.6, 48, 24), material({ type: 'standard', color: 0xffffff, metalness: 1, roughness: 0.15 }), [-0.7, 0, 0]))
    scene.add(mesh(new THREE.SphereGeometry(0.6, 48, 24), material({ type: 'physical', color: 0xd23a3a, metalness: 0.2, roughness: 0.4 }), [0.7, 0, 0]))
    return { scene, camera: camera([0, 0.3, 3]), env: { source: 'room', background: true, blur: 0.3 } }
  },
  // The sky (three's Sky, its clouds too) as light and background, no sun light, under ACES as
  // Day Goes By draws it.
  sky: () => {
    const c = CASES.room()
    return { ...c, camera: camera([0, 0.2, 3], [0, 0.7, 0]), toneMapping: THREE.ACESFilmicToneMapping, env: { source: 'sky', sunElevation: 12, sunAzimuth: 200, haze: 2, clouds: 0.4, sunLight: false, background: true } }
  },
  // Render 3D's effects as Firefly Bokeh sets them: glowing spheres before and behind the focus,
  // a torus at it, bloom, depth of field and a vignette under ACES.
  effects: () => {
    const scene = scene3d('#04060c', true)
    const glow = material({ type: 'standard', color: 0xffd46b, emissive: 0xffd46b, emissiveIntensity: 2 })
    for (const [x, y, z] of [[-1.6, 0.8, 1.5], [1.4, -0.6, -2], [0.3, 1.1, -0.5], [-0.8, -0.9, 0.6]] as const) {
      scene.add(mesh(new THREE.SphereGeometry(0.18, 24, 12), glow, [x, y, z]))
    }
    const t = mesh(new THREE.TorusGeometry(1, 0.3, 32, 120), material({ type: 'physical', color: 0x3d8fb0, metalness: 0.5, roughness: 0.35 }))
    t.rotation.set(0.5, 0.3, 0)
    scene.add(t, r().createDirectionalLight(0xb4c8ff, 3, [3, 5, 6], false))
    return {
      scene,
      camera: camera([0, 0.3, 4.5]),
      toneMapping: THREE.ACESFilmicToneMapping,
      exposure: 1.1,
      fx: { effects: true, toneMapping: 'aces', exposure: 1.1, bloom: true, bloomStrength: 1.1, bloomRadius: 0.6, bloomThreshold: 0.35, dof: true, focus: 4.5, aperture: 4, maxBlur: 0.02, vignette: true, vignetteAmount: 1.1 },
    }
  },
  // Render 3D's Ambient Occlusion alone, at its defaults.
  occlusion: () => ({ scene: corner(), camera: camera([1.4, 1.8, 3.4], [-0.2, 0.5, -0.5]), fx: { effects: true, ao: true } }),
  // And through a flat camera, wide and half strong, before depth of field.
  occlusionFlat: () => ({
    scene: corner(),
    camera: flat([1.6, 2.2, 3.6], [-0.1, 0.6, -0.4], 1.7),
    toneMapping: THREE.ACESFilmicToneMapping,
    fx: { effects: true, toneMapping: 'aces', ao: true, aoRadius: 1.2, aoIntensity: 0.6, dof: true, focus: 4.5, aperture: 3, maxBlur: 0.01 },
  }),
  // Render 3D's Depth: near things light, black at Depth Range.
  depth: () => ({ scene: corner(), camera: camera([1.4, 1.8, 3.4], [-0.2, 0.5, -0.5]), depth: 6 }),
  depthFlat: () => ({ scene: corner(), camera: flat([1.6, 2.2, 3.6], [-0.1, 0.6, -0.4], 1.7), depth: 5 }),
  // Instances 3D's copies: one white standard material whose glow takes each copy's colour (its
  // onBeforeCompile, copied from instances-3d/node.ts), Glow 1.6 as `emissive * 0.5`.
  glow: () => {
    const scene = scene3d('#05060a', true)
    const m = material({ color: 0xffffff }) as THREE.MeshStandardMaterial
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec3 totalEmissiveRadiance = emissive;',
        '#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )\n  vec3 totalEmissiveRadiance = emissive * vColor.rgb;\n#else\n  vec3 totalEmissiveRadiance = emissive;\n#endif',
      )
    }
    m.customProgramCacheKey = () => 'latch-instance-glow'
    m.emissive.set(0xffffff)
    m.emissiveIntensity = 1.6 * 0.5
    const copies = new THREE.InstancedMesh(new THREE.SphereGeometry(0.3, 24, 12), m, 9)
    const a = new THREE.Color('#3a7bff'), b = new THREE.Color('#ff3df0'), c = new THREE.Color(), at = new THREE.Object3D()
    for (let i = 0; i < 9; i++) {
      at.position.set((i % 3) - 1, Math.floor(i / 3) - 1, 0)
      at.updateMatrix()
      copies.setMatrixAt(i, at.matrix)
      copies.setColorAt(i, c.copy(a).lerp(b, i / 8))
    }
    copies.castShadow = copies.receiveShadow = true
    scene.add(copies, r().createDirectionalLight(0xffffff, 1.5, [2, 3, 4], false), new THREE.AmbientLight(0xffffff, 0.3))
    return { scene, camera: camera([0, 0, 4]), glow: true }
  },
  // A glTF's copies of a mesh with a morph target, each in its own colour, on the floor their shadows fall on.
  copies: () => {
    const scene = scene3d('#1f2d3d', true)
    // (a file's shapes are plain buffers)
    const ball = new THREE.BufferGeometry().copy(new THREE.SphereGeometry(0.28, 32, 16))
    // Its upper half drawn up into a point.
    const at = ball.attributes.position, up = new Float32Array(at.count * 3)
    for (let i = 0; i < at.count; i++) up[i * 3 + 1] = Math.max(0, at.getY(i)) ** 2 * 6
    ball.morphAttributes.position = [new THREE.BufferAttribute(up, 3)]
    ball.morphTargetsRelative = true
    const copies = new THREE.InstancedMesh(ball, material({ color: 0xffffff, roughness: 0.6 }), 6)
    copies.morphTargetInfluences = [0.7]
    const place = new THREE.Object3D(), c = new THREE.Color()
    for (let i = 0; i < 6; i++) {
      place.position.set((i % 3) * 0.9 - 0.9, 0.3, Math.floor(i / 3) * -1)
      place.rotation.set(0, 0, (i - 2.5) * 0.2)
      place.scale.setScalar(0.8 + i * 0.08)
      place.updateMatrix()
      copies.setMatrixAt(i, place.matrix)
      copies.setColorAt(i, c.setHSL(i / 6, 0.7, 0.55))
    }
    copies.castShadow = copies.receiveShadow = true
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), material({ color: 0x8899aa }))
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    scene.add(copies, floor, r().createDirectionalLight(0xffffff, 1.5, [2, 3, 2], true), new THREE.AmbientLight(0xffffff, 0.3))
    return { scene, camera: camera([0.4, 1.8, 3.2], [0, 0.3, -0.4]) }
  },
  // No background: the canvas is clear where nothing is drawn; a see-through plane over a box.
  // Heightfield 3D's wireframe (Neon Hills): a flat grid and a sphere, lit, their triangles' edges drawn as lines; the
  // sphere without an index, so both of three's wireframe indexes are drawn.
  wireframe: () => {
    const scene = scene3d('#0b0618', true)
    const grid = material({ type: 'standard', color: 0xff4fd8 })
    grid.side = THREE.DoubleSide
    grid.wireframe = true
    const plane = mesh(new THREE.PlaneGeometry(4, 4, 24, 24), grid)
    plane.rotation.x = -Math.PI / 2
    const ball = material({ type: 'standard', color: 0x4fd8ff })
    ball.wireframe = true
    const sphere = mesh(new THREE.SphereGeometry(0.7, 16, 12).toNonIndexed(), ball)
    sphere.position.set(0, 0.8, 0)
    scene.add(plane, sphere, new THREE.AmbientLight(0xffffff, 0.3))
    scene.add(r().createDirectionalLight(0xffffff, 1.5, [2, 3, 4], false))
    return { scene, camera: camera([0, 2.2, 4]) }
  },
  // A wired texture as a material's map (Material 3D's Color Map): a plane and a box showing a picture whose
  // corners differ, sampled raw (the app's CanvasTexture has no colour space) and magnified.
  maps: () => {
    const picture = document.createElement('canvas')
    picture.width = 64
    picture.height = 32
    const g = picture.getContext('2d')!
    const fills: [string, number, number][] = [['#e8403a', 0, 0], ['#3ae86b', 32, 0], ['#3a6be8', 0, 16], ['#e8d43a', 32, 16]]
    for (const [fill, x, y] of fills) {
      g.fillStyle = fill
      g.fillRect(x, y, 32, 16)
    }
    g.fillStyle = '#ffffff'
    g.fillRect(4, 4, 10, 4)
    const map = new THREE.CanvasTexture(picture)
    const scene = scene3d('#101018', true)
    const flat = material({ type: 'standard', color: 0xffffff, roughness: 0.8 })
    ;(flat as THREE.MeshStandardMaterial).map = map
    const box = material({ type: 'standard', color: 0xffffff, roughness: 0.5 })
    ;(box as THREE.MeshStandardMaterial).map = map
    scene.add(mesh(new THREE.PlaneGeometry(2.4, 1.2), flat, [-0.6, 0.3, 0]), mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), box, [1.1, -0.5, 0.4]))
    scene.children[scene.children.length - 1].rotation.set(0.5, 0.6, 0)
    scene.add(new THREE.AmbientLight(0xffffff, 0.6), r().createDirectionalLight(0xffffff, 1.2, [2, 3, 4], false))
    return { scene, camera: camera([0, 0, 3.2]), picture }
  },
  // A rigged glTF's meshes: a post of nine rings on three bones, bent and twisted, whose top a morph target
  // swells; a second one of the same skeleton, bound where it stands beside it; both casting their bent shadows.
  skinned: () => {
    const scene = scene3d('#101018', true)
    const tube = new THREE.CylinderGeometry(0.28, 0.28, 2, 8, 8)
    // Arrays, as a glTF's geometry is.
    const post = new THREE.BufferGeometry().copy(tube)
    const at = post.getAttribute('position')
    const joints = new Float32Array(at.count * 4)
    const weights = new Float32Array(at.count * 4)
    const swell = new Float32Array(at.count * 3)
    for (let i = 0; i < at.count; i++) {
      const y = at.getY(i) + 1
      const low = Math.min(1, Math.floor(y))
      joints.set([low, low + 1, 0, 0], i * 4)
      weights.set([1 - (y - low), y - low, 0, 0], i * 4)
      if (y > 1.4) swell.set([at.getX(i) * 0.8, 0.1, at.getZ(i) * 0.8], i * 3)
    }
    post.setAttribute('skinIndex', new THREE.BufferAttribute(joints, 4))
    post.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4))
    post.morphAttributes.position = [new THREE.BufferAttribute(swell, 3)]
    post.morphTargetsRelative = true
    const bones = [new THREE.Bone(), new THREE.Bone(), new THREE.Bone()]
    bones[0].position.y = -1
    bones[1].position.y = bones[2].position.y = 1
    bones[0].add(bones[1])
    bones[1].add(bones[2])
    bones[0].updateMatrixWorld(true)
    const skeleton = new THREE.Skeleton(bones)
    const rigged = (color: number, x: number, morph: number, bind: THREE.Matrix4 | null) => {
      const o = new THREE.SkinnedMesh(post, material({ type: 'standard', color, roughness: 0.5 }))
      o.position.x = x
      o.castShadow = o.receiveShadow = true
      o.morphTargetInfluences = [morph]
      o.updateMatrixWorld(true)
      o.bind(skeleton, bind ?? o.matrixWorld)
      scene.add(o)
    }
    scene.add(bones[0])
    rigged(0xff8a5c, 0, 0.8, new THREE.Matrix4())
    rigged(0x5cc8ff, 0.8, 0, null)
    bones[1].rotation.set(0.2, 0.5, 0.7)
    bones[2].rotation.set(0, 0.4, -0.9)
    const wall = mesh(new THREE.PlaneGeometry(6, 6), material({ type: 'standard', color: 0x808890 }), [0, 0, -1])
    scene.add(wall, new THREE.AmbientLight(0xffffff, 0.4), r().createDirectionalLight(0xffffff, 1.6, [2, 3, 5], true))
    return { scene, camera: camera([0.4, 0.3, 4]) }
  },
  // Maps that wrap mirrored, or each axis its own way (a glTF sampler can say so), smooth and nearest, on lit and
  // unlit surfaces.
  wraps: () => {
    const picture = document.createElement('canvas')
    picture.width = picture.height = 16
    const g = picture.getContext('2d')!
    g.fillStyle = '#e8d43a'
    g.fillRect(0, 0, 16, 16)
    g.fillStyle = '#3a6be8'
    g.fillRect(0, 0, 8, 5)
    g.fillStyle = '#e8403a'
    g.fillRect(3, 9, 4, 7)
    const scene = scene3d('#101018', true)
    scene.add(new THREE.AmbientLight(0xffffff, 2))
    const { RepeatWrapping: repeat, ClampToEdgeWrapping: clamp, MirroredRepeatWrapping: mirror } = THREE
    const wraps: [THREE.Wrapping, THREE.Wrapping][] = [[repeat, clamp], [clamp, repeat], [mirror, mirror], [mirror, repeat]]
    wraps.forEach(([s, t], i) => {
      for (const nearest of [false, true]) {
        const map = new THREE.Texture(picture, undefined, s, t)
        map.needsUpdate = true
        map.flipY = false
        map.colorSpace = THREE.SRGBColorSpace
        map.generateMipmaps = false
        map.magFilter = map.minFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter
        map.repeat.set(2.5, 2.5)
        map.offset.set(-0.75, -0.75)
        const at = i * 2 + Number(nearest)
        const surface = at % 3 ? new THREE.MeshStandardMaterial({ map, roughness: 0.8 }) : new THREE.MeshBasicMaterial({ map })
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), surface)
        panel.position.set((i - 1.5) * 1.25, nearest ? -0.63 : 0.63, 0)
        scene.add(panel)
      }
    })
    return { scene, camera: camera([0, 0, 4]), picture }
  },
  // A glTF's maps as three's loader makes them (a Texture of a decoded picture, `flipY` off, repeating): an sRGB
  // colour map moved and scaled, one turned by glTF's own matrix (KHR_texture_transform's T * R * S), and a box with
  // a metal-roughness map, occlusion and an emissive map read through its second UVs.
  gltfMaps: () => {
    const picture = document.createElement('canvas')
    picture.width = 64
    picture.height = 32
    const g = picture.getContext('2d')!
    const fills: [string, number, number][] = [['#e8403a', 0, 0], ['#3ae86b', 32, 0], ['#3a6be8', 0, 16], ['#e8d43a', 32, 16]]
    for (const [fill, x, y] of fills) {
      g.fillStyle = fill
      g.fillRect(x, y, 32, 16)
    }
    g.fillStyle = '#ffffff'
    g.fillRect(4, 4, 10, 4)
    const texture = (colorSpace: string, channel = 0) => {
      const t = new THREE.Texture(picture)
      t.flipY = false
      t.colorSpace = colorSpace
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.channel = channel
      t.needsUpdate = true
      return t
    }
    const moved = texture(THREE.SRGBColorSpace)
    moved.offset.set(0.25, 0)
    moved.repeat.set(2, 2)
    const turned = texture(THREE.SRGBColorSpace)
    const [rot, k] = [0.4, 1.5]
    turned.rotation = rot
    turned.repeat.set(k, k)
    turned.matrix.set(k * Math.cos(rot), k * Math.sin(rot), 0, -k * Math.sin(rot), k * Math.cos(rot), 0, 0, 0, 1)
    turned.matrixAutoUpdate = false
    const data = texture(THREE.NoColorSpace)
    const scene = scene3d('#101018', true)
    const left = material({ type: 'standard', color: 0xffffff, roughness: 0.8 }) as THREE.MeshStandardMaterial
    left.map = moved
    const right = material({ type: 'standard', color: 0xffffff, roughness: 0.8 }) as THREE.MeshStandardMaterial
    right.map = turned
    const lit = material({ type: 'standard', color: 0xffffff, roughness: 1, metalness: 1 }) as THREE.MeshStandardMaterial
    lit.metalnessMap = lit.roughnessMap = lit.aoMap = data
    lit.aoMapIntensity = 0.7
    lit.emissive.setRGB(1, 1, 1)
    lit.emissiveMap = texture(THREE.SRGBColorSpace, 1)
    // Arrays, as a glTF's geometry is (not a BoxGeometry, which a native host builds from its parameters).
    const box = new THREE.BufferGeometry().copy(new THREE.BoxGeometry(0.8, 0.8, 0.8))
    // The second UVs: the first turned a quarter.
    const uv = box.getAttribute('uv') as THREE.BufferAttribute
    const uv1 = new Float32Array(uv.count * 2)
    for (let i = 0; i < uv.count; i++) uv1.set([1 - uv.getY(i), uv.getX(i)], i * 2)
    box.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2))
    scene.add(mesh(new THREE.PlaneGeometry(1.4, 1.4), left, [-0.9, 0.35, 0]), mesh(new THREE.PlaneGeometry(1.4, 1.4), right, [0.75, 0.45, -0.2]))
    scene.add(mesh(box, lit, [0, -0.75, 0.4]))
    scene.children[scene.children.length - 1].rotation.set(0.5, 0.6, 0)
    scene.add(new THREE.AmbientLight(0xffffff, 0.6), r().createDirectionalLight(0xffffff, 1.2, [2, 3, 4], false))
    return { scene, camera: camera([0, 0, 3.2]), picture }
  },
  // A glTF's finishes (its material extensions), in a lit room: lacquer, velvet, a soap film, brushed metal, a dim
  // and a tinted highlight, clay, and a glow stronger than one.
  finishes: () => {
    const looks: THREE.MeshPhysicalMaterialParameters[] = [
      { color: 0x992222, roughness: 0.7, clearcoat: 1, clearcoatRoughness: 0.1 },
      { color: 0x222244, roughness: 0.9, sheen: 1, sheenRoughness: 0.4, sheenColor: new THREE.Color(0.9, 0.5, 0.7) },
      { color: 0x888888, roughness: 0.2, metalness: 1, iridescence: 1, iridescenceIOR: 1.6 },
      { color: 0xbb9955, roughness: 0.4, metalness: 1, anisotropy: 0.8, anisotropyRotation: 0.6 },
      { color: 0x336633, roughness: 0.3, specularIntensity: 0.2 },
      { color: 0x333333, roughness: 0.3, ior: 2, specularColor: new THREE.Color(1, 0.5, 0.2) },
      { color: 0xaa7755, roughness: 1, diffuseRoughness: 1 },
      { color: 0x111111, roughness: 1, emissive: new THREE.Color(0.1, 0.3, 0.2), emissiveIntensity: 2.5 },
    ]
    const scene = scene3d('#101018', false)
    looks.forEach((look, i) => scene.add(mesh(new THREE.SphereGeometry(0.42, 48, 32), new THREE.MeshPhysicalMaterial(look), [(i % 4) - 1.5, i < 4 ? 0.5 : -0.5, 0])))
    scene.add(r().createDirectionalLight(0xffffff, 2, [2, 3, 4], false))
    return { scene, camera: camera([0, 0, 3.2]), env: { source: 'room', background: false } }
  },
  // The maps of those finishes, one a panel, from one picture whose quarters differ in every channel: the clear coat
  // and its roughness, the sheen's colour and roughness, the soap film and its thickness, which way the metal is
  // brushed, the highlight's strength and colour, clay's roughness; then glass that's clear in places, and glass
  // thicker in places (which splits its colours). Every third reads the second UVs.
  finishMaps: () => {
    const picture = document.createElement('canvas')
    picture.width = picture.height = 32
    const g = picture.getContext('2d')!
    const fills: [string, number, number][] = [['rgb(255,40,20)', 0, 0], ['rgb(30,230,90)', 16, 0], ['rgb(70,110,255)', 0, 16], ['rgb(240,220,200)', 16, 16]]
    for (const [fill, x, y] of fills) {
      g.fillStyle = fill
      g.fillRect(x, y, 16, 16)
    }
    const map = (at: number, colorSpace: string = THREE.NoColorSpace): THREE.Texture => {
      const t = new THREE.Texture(picture)
      t.flipY = false
      t.colorSpace = colorSpace
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.channel = at % 3 === 2 ? 1 : 0
      t.needsUpdate = true
      return t
    }
    const srgb = THREE.SRGBColorSpace
    const looks: THREE.MeshPhysicalMaterialParameters[] = [
      { color: 0x992222, roughness: 0.7, clearcoat: 1, clearcoatRoughness: 0.1, clearcoatMap: map(0) },
      { color: 0x992222, roughness: 0.7, clearcoat: 1, clearcoatRoughness: 0.8, clearcoatRoughnessMap: map(1) },
      { color: 0x222244, roughness: 0.9, sheen: 1, sheenRoughness: 0.4, sheenColor: new THREE.Color(1, 1, 1), sheenColorMap: map(2, srgb) },
      { color: 0x222244, roughness: 0.9, sheen: 1, sheenRoughness: 0.6, sheenColor: new THREE.Color(0.9, 0.5, 0.7), sheenRoughnessMap: map(3) },
      { color: 0x888888, roughness: 0.3, metalness: 1, iridescence: 1, iridescenceIOR: 1.6, iridescenceMap: map(4) },
      { color: 0x888888, roughness: 0.3, metalness: 1, iridescence: 1, iridescenceIOR: 1.6, iridescenceThicknessRange: [150, 600], iridescenceThicknessMap: map(5) },
      { color: 0xbb9955, roughness: 0.4, metalness: 1, anisotropy: 0.8, anisotropyRotation: 0.6, anisotropyMap: map(6) },
      { color: 0x336633, roughness: 0.3, specularIntensityMap: map(7) },
      { color: 0x333333, roughness: 0.3, ior: 2, specularColor: new THREE.Color(1, 1, 1), specularColorMap: map(8, srgb) },
      { color: 0xaa7755, roughness: 1, diffuseRoughness: 1, diffuseRoughnessMap: map(9) },
      { roughness: 0.05, transmission: 1, transmissionMap: map(10) },
      { roughness: 0.05, transmission: 1, thickness: 0.6, ior: 1.5, dispersion: 4, thicknessMap: map(11) },
    ]
    const scene = scene3d('#506070', false)
    const uv = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
      const from = geometry.getAttribute('uv') as THREE.BufferAttribute
      const second = new Float32Array(from.count * 2)
      for (let i = 0; i < from.count; i++) second.set([1 - from.getY(i), from.getX(i)], i * 2)
      // (arrays, as a glTF's geometry is, not one a native host builds from its parameters)
      return new THREE.BufferGeometry().copy(geometry).setAttribute('uv1', new THREE.BufferAttribute(second, 2))
    }
    const ball = uv(new THREE.SphereGeometry(0.38, 48, 32))
    looks.forEach((look, i) => {
      const one = mesh(ball, new THREE.MeshPhysicalMaterial(look), [((i % 4) - 1.5) * 0.9, (1 - Math.floor(i / 4)) * 0.85, 0])
      one.rotation.y = -0.6
      scene.add(one)
    })
    for (let i = 0; i < 6; i++) scene.add(mesh(new THREE.BoxGeometry(0.12, 0.8, 0.05), material({ type: 'basic', color: i % 2 ? 0xffffff : 0x202020 }), [i * 0.3 + 0.1, -0.85, -0.8]))
    scene.add(r().createDirectionalLight(0xffffff, 2, [2, 3, 4], false))
    return { scene, camera: camera([0, 0, 3.4]), env: { source: 'room', background: false }, picture }
  },
  // A Phong material's specular map, its highlight showing through some of its quarters (an OBJ's `map_Ks`, an FBX's).
  specularMap: () => {
    const { picture } = toonPicture()
    const map = new THREE.Texture(picture)
    map.flipY = false
    map.needsUpdate = true
    const scene = scene3d('#101018', false)
    const shiny = new THREE.MeshPhongMaterial({ color: 0x334455, specular: 0xffffff, shininess: 20, specularMap: map })
    scene.add(mesh(new THREE.BufferGeometry().copy(new THREE.SphereGeometry(0.9, 48, 32)), shiny))
    scene.add(r().createDirectionalLight(0xffffff, 2, [1, 1, 4], false), new THREE.AmbientLight(0xffffff, 0.4))
    return { scene, camera: camera([0, 0, 3]), picture }
  },
  // Glass (transmission and volume) before a striped wall.
  glass: () => {
    const scene = scene3d('#203040', false)
    for (let i = 0; i < 8; i++) {
      const bar = material({ type: 'standard', color: i % 2 ? 0xd04030 : 0xe0e0d0, roughness: 1 })
      scene.add(mesh(new THREE.BoxGeometry(0.3, 2, 0.1), bar, [i * 0.4 - 1.4, 0, -1]))
    }
    const clear = new THREE.MeshPhysicalMaterial({ roughness: 0, transmission: 1, thickness: 0.4, ior: 1.4 })
    const tinted = new THREE.MeshPhysicalMaterial({ roughness: 0.3, transmission: 1, thickness: 0.8, attenuationDistance: 0.5, attenuationColor: new THREE.Color(0.2, 0.8, 0.5) })
    scene.add(mesh(new THREE.SphereGeometry(0.5, 48, 32), clear, [-0.6, 0, 0.3]), mesh(new THREE.SphereGeometry(0.5, 48, 32), tinted, [0.6, 0, 0.3]))
    scene.add(new THREE.AmbientLight(0xffffff, 1), r().createDirectionalLight(0xffffff, 1.5, [2, 3, 4], false))
    return { scene, camera: camera([0, 0, 3.2]) }
  },
  // Glass where nothing is drawn behind part of it, seen from both its sides, with a translucent pane before it, tone
  // mapped: what it lets through is drawn on its own first, as light, and the pane blends over the encoded picture.
  glassClear: () => {
    const scene = scene3d(null, false)
    scene.add(mesh(new THREE.BoxGeometry(0.8, 3, 0.1), material({ type: 'standard', color: 0xd04030, roughness: 1 }), [-0.7, 0, -1]))
    const glass = new THREE.MeshPhysicalMaterial({ roughness: 0.1, transmission: 1, thickness: 0.4, ior: 1.4, side: THREE.DoubleSide })
    scene.add(mesh(new THREE.SphereGeometry(0.7, 48, 32), glass))
    const pane = material({ type: 'basic', color: 0x40a0ff, opacity: 0.4, transparent: true })
    scene.add(mesh(new THREE.PlaneGeometry(0.8, 2.4), pane, [0.5, 0, 1]))
    return { scene, camera: camera([0, 0, 3.2]), toneMapping: THREE.ACESFilmicToneMapping, exposure: 1.2 }
  },
  // A glTF's lights: a sun and a spot, each shining along its own -Z (its target a child of its own), turned by the
  // node that has it; and a bare lamp.
  gltfLights: () => {
    const scene = scene3d('#101018', false)
    const white = material({ type: 'standard', color: 0xffffff, roughness: 0.8 })
    const floor = mesh(new THREE.PlaneGeometry(6, 6), white, [0, -0.8, 0])
    floor.rotation.x = -Math.PI / 2
    scene.add(floor, mesh(new THREE.SphereGeometry(0.5, 32, 16), white, [0, -0.2, 0]))
    const ahead = <T extends THREE.DirectionalLight | THREE.SpotLight>(l: T, at: [number, number, number], turn: [number, number, number]): T => {
      l.target.position.set(0, 0, -1)
      l.add(l.target)
      l.position.set(...at)
      l.rotation.set(...turn)
      return l
    }
    const holder = new THREE.Group()
    holder.rotation.y = 0.5
    holder.add(ahead(new THREE.SpotLight(0x66aaff, 30, 0, 0.5, 0.4), [0.8, 2, 1], [-1.2, 0.3, 0]))
    const lamp = new THREE.PointLight(0xff8844, 2, 4)
    lamp.position.set(-1.2, 0, 0.6)
    scene.add(ahead(new THREE.DirectionalLight(0xffffff, 0.6), [3, 0, 0], [-0.6, 0.9, 0]), holder, lamp)
    return { scene, camera: camera([0, 0.4, 3.2]) }
  },
  // A wired map shown far smaller than its size: a fine checker on a floor running into the distance and on a small
  // card, which WebGL draws from the map's mips (a CanvasTexture's LinearMipmapLinear) and which alias without them.
  mipmaps: () => {
    const picture = document.createElement('canvas')
    picture.width = picture.height = 256
    const g = picture.getContext('2d')!
    for (let y = 0; y < 256; y += 4) {
      for (let x = 0; x < 256; x += 4) {
        g.fillStyle = (x + y) % 8 === 0 ? '#f2f2f2' : x < 128 ? '#c0392b' : '#1f4e8c'
        g.fillRect(x, y, 4, 4)
      }
    }
    const map = new THREE.CanvasTexture(picture)
    const scene = scene3d('#101018', false)
    const floor = new THREE.MeshBasicMaterial({ map })
    const card = new THREE.MeshBasicMaterial({ map })
    const ground = mesh(new THREE.PlaneGeometry(6, 14), floor, [0, -0.8, -5])
    ground.rotation.x = -Math.PI / 2
    scene.add(ground, mesh(new THREE.PlaneGeometry(0.5, 0.5), card, [1.1, 0.6, 0]))
    return { scene, camera: camera([0, 0, 3.2]), picture }
  },
  // A script's canvas as the scene's background (the holiday flows' skies), behind a lit box. Its
  // texture's settings are the script's: linear both ways, no colour space of its own.
  'picture-background': () => {
    const picture = document.createElement('canvas')
    picture.width = 64
    picture.height = 36
    const g = picture.getContext('2d')!
    const sky = g.createLinearGradient(0, 0, 0, 36)
    sky.addColorStop(0, '#0b1c4a')
    sky.addColorStop(1, '#f2a65a')
    g.fillStyle = sky
    g.fillRect(0, 0, 64, 36)
    g.fillStyle = '#fff6d0'
    g.beginPath()
    g.arc(14, 9, 5, 0, Math.PI * 2)
    g.fill()
    const scene = scene3d(null, false)
    const texture = new THREE.Texture(picture)
    texture.minFilter = texture.magFilter = THREE.LinearFilter
    texture.generateMipmaps = false
    texture.needsUpdate = true
    scene.background = texture
    scene.add(mesh(new THREE.BoxGeometry(1, 1, 1), material({ type: 'standard', color: 0x4488ff })))
    return { scene, camera: camera([2, 1.5, 3]), picture }
  },
  // Two suns, the first casting no shadow and the second casting one (Day Goes By's sky and sun).
  'plain-then-casting': () => {
    const scene = scene3d('#101018', true)
    scene.add(new THREE.AmbientLight(0xffffff, 0.2))
    scene.add(r().createDirectionalLight(0x6688ff, 0.8, [-3, 4, 2], false))
    scene.add(r().createDirectionalLight(0xffe0b0, 1.6, [3, 5, 2], true))
    const floor = mesh(new THREE.PlaneGeometry(8, 8), material({ type: 'standard', color: 0xcccccc }), [0, -0.5, 0])
    floor.rotation.x = -Math.PI / 2
    scene.add(floor, mesh(new THREE.BoxGeometry(1, 1, 1), material({ type: 'standard', color: 0xff8844 })))
    return { scene, camera: camera([2.5, 2, 3.5]) }
  },
  // Heightfield 3D: a grid lifted by a picture's brightness (displacementMap) and lit through it (bumpMap), built
  // as the node builds it; `heightfield-wire` is Neon Hills' Wireframe.
  heightfield: () => {
    const picture = document.createElement('canvas')
    picture.width = picture.height = 64
    const g = picture.getContext('2d')!
    g.fillStyle = '#000000'
    g.fillRect(0, 0, 64, 64)
    const hills: [number, number, number][] = [[20, 22, 18], [44, 40, 22], [16, 50, 10]]
    for (const [x, y, rad] of hills) {
      const grad = g.createRadialGradient(x, y, 0, x, y, rad)
      grad.addColorStop(0, '#ffffff')
      grad.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = grad
      g.fillRect(0, 0, 64, 64)
    }
    const map = new THREE.CanvasTexture(picture)
    const m = material({ type: 'standard', side: 'double' }) as THREE.MeshStandardMaterial
    m.displacementMap = m.bumpMap = map
    m.displacementScale = 1.2
    m.bumpScale = 0.6
    m.roughness = 0.9
    m.color.set('#8fb37a')
    const geometry = new THREE.PlaneGeometry(4, 4, 48, 48)
    geometry.rotateX(-Math.PI / 2)
    const scene = scene3d('#101018', true)
    scene.add(mesh(geometry, m), new THREE.AmbientLight(0xffffff, 0.4))
    scene.add(r().createDirectionalLight(0xffffff, 1.4, [3, 4, 2], false))
    return { scene, camera: camera([0, 3, 4.2]), picture }
  },
  'heightfield-wire': () => {
    const c = CASES.heightfield()
    c.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
      if (m?.displacementMap) {
        m.wireframe = true
        m.color.set('#ff4fd8')
      }
    })
    return c
  },
  // Particles 3D as Spark Fountain sets it (three.quarks 0.18: a cone fountain, additive, its sprite the node's
  // radial gradient), stepped a second at 60 fps; the batch's particles drawn as they are.
  particles: () => {
    const {
      ApplyForce, BatchedRenderer, Bezier, ColorOverLife, ConeEmitter, ConstantColor, ConstantValue, Gradient,
      IntervalValue, ParticleSystem, PiecewiseBezier, RenderMode, SizeOverLife, Vector3: QV3, Vector4: QV4,
    } = Q!
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const g = canvas.getContext('2d')!
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.4, 'rgba(255,255,255,0.6)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, 64, 64)
    const material = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false })
    material.blending = THREE.AdditiveBlending
    const scene = scene3d('#07070c', true)
    const group = new THREE.Group()
    const batch = new BatchedRenderer()
    group.add(batch)
    scene.add(group)
    const s = new THREE.Color('#fff1b0')
    const e = new THREE.Color('#ff3b1f')
    const system = new ParticleSystem({
      duration: 1,
      looping: true,
      shape: new ConeEmitter({ radius: 0.05, angle: (18 * Math.PI) / 180 }),
      startLife: new IntervalValue(1.6 * 0.6, 1.6),
      startSpeed: new IntervalValue(4 * 0.7, 4),
      startSize: new IntervalValue(0.08 * 0.7, 0.08),
      startColor: new ConstantColor(new QV4(1, 1, 1, 1)),
      emissionOverTime: new ConstantValue(120),
      material,
      renderMode: RenderMode.BillBoard,
      worldSpace: false,
    })
    system.addBehavior(new ColorOverLife(new Gradient([[new QV3(s.r, s.g, s.b), 0], [new QV3(e.r, e.g, e.b), 1]], [[1, 0], [0.8, 0.6], [0, 1]])))
    system.addBehavior(new SizeOverLife(new PiecewiseBezier([[new Bezier(1, 1, 0.3, 0.3), 0]])))
    system.addBehavior(new ApplyForce(new QV3(0, -1, 0), new ConstantValue(4)))
    system.emitter.rotation.x = -Math.PI / 2
    group.add(system.emitter)
    batch.addSystem(system)
    for (let i = 0; i < 60; i++) batch.update(1 / 60)
    return { scene, camera: camera([0, 1.5, 5], [0, 1.2, 0]) }
  },
  // Gaussian Splat as Splat Galaxy sets it: the galaxy sample, turned 25° about x.
  splats: () => {
    const { lib, galaxy } = SPARK!
    galaxy.rotation.set((25 * Math.PI) / 180, 0.4, 0)
    return splatScene(lib, galaxy, camera([0, 0.4, 2.6], [0, 0, 0]))
  },
  // A scan whose colours change with where they are seen from, turned, scaled, tinted and moved.
  shinySplats: () => {
    const { lib, shiny } = SPARK!
    shiny.rotation.set(Math.PI, 0.6, 0.2)
    shiny.scale.setScalar(0.8)
    shiny.position.set(0.2, 0.1, 0)
    shiny.recolor.set(1, 0.9, 0.8)
    return splatScene(lib, shiny, camera([1.2, 0.8, 2.4], [0, 0, 0]))
  },
  // Environment 3D's HDRI: a small sky (blue overhead, a warm horizon, a sun many times brighter
  // than white) as light and background, on a mirror-like ball and a rough one.
  hdri: () => {
    const c = CASES.room()
    const hdr = rgbeFile(64, 32, (u, v) => {
      const sun = Math.exp(-(((u - 0.3) * 64) ** 2 + ((v - 0.7) * 32) ** 2) / 4) * 40
      const sky: [number, number, number] = v > 0.5 ? [0.2 + 0.6 * (1 - v), 0.35 + 0.5 * (1 - v), 0.9] : [0.25, 0.2, 0.15]
      return [sky[0] + sun, sky[1] + sun * 0.9, sky[2] + sun * 0.7]
    })
    const url = `data:application/octet-stream;base64,${btoa(String.fromCharCode(...hdr))}`
    return { ...c, camera: camera([0, 0.3, 3]), env: { source: 'hdri', hdriUrl: url, background: true, blur: 0 }, hdr }
  },
  // Points 3D's look: a PointsMaterial with the node's soft dot (its canvas, made as the node makes
  // it), sized in world units and shrinking with distance, added (Glow) as the node draws it; a
  // second cloud at a fixed size in pixels, blended normally; and points too small for a pixel,
  // which WebGL draws a pixel wide.
  points: () => {
    const picture = document.createElement('canvas')
    picture.width = picture.height = 64
    const g = picture.getContext('2d')!
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.4, 'rgba(255,255,255,0.8)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, 64, 64)
    const map = new THREE.CanvasTexture(picture)
    map.colorSpace = THREE.SRGBColorSpace
    const scene = scene3d('#05060a', false)
    const cloud = (xyz: number[], m: THREE.PointsMaterial) => {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
      const p = new THREE.Points(geometry, m)
      p.frustumCulled = false
      scene.add(p)
      return p
    }
    const spiral: number[] = []
    for (let i = 0; i < 60; i++) {
      const t = i / 60
      spiral.push(Math.cos(t * 12) * (0.3 + t), Math.sin(t * 12) * (0.3 + t) * 0.6, 1.2 - t * 3)
    }
    cloud(spiral, new THREE.PointsMaterial({ size: 0.12, sizeAttenuation: true, map, transparent: true, depthWrite: false, color: 0x7dd3fc, opacity: 0.8, blending: THREE.AdditiveBlending }))
    const grid: number[] = []
    for (let i = 0; i < 25; i++) grid.push((i % 5) * 0.45 - 0.9, Math.floor(i / 5) * 0.3 - 0.6, -0.8)
    cloud(grid, new THREE.PointsMaterial({ size: 14, sizeAttenuation: false, map, transparent: true, depthWrite: false, color: 0xffb347 }))
    const dust: number[] = []
    for (let i = 0; i < 24; i++) dust.push(i * 0.1 - 1.2, 0.9, 0)
    cloud(dust, new THREE.PointsMaterial({ size: 0.0005, color: 0xffffff }))
    return { scene, camera: camera([0, 0.4, 3]), picture }
  },
  // Clouds whose points have colours of their own, as a scan's do: solid ones, tinted by the material, and ones with an
  // alpha each.
  colourPoints: () => {
    const scene = scene3d('#203040', false)
    const cloud = (size: number, z: number, m: THREE.PointsMaterialParameters) => {
      const [xyz, colours]: number[][] = [[], []]
      for (let i = 0; i < 96; i++) {
        xyz.push((i % 12) * 0.22 - 1.2, Math.floor(i / 12) * 0.22 - 0.75 + z * 0.1, z)
        colours.push(...[(i % 12) / 11, Math.floor(i / 12) / 7, 1 - (i % 12) / 11, (i % 5) / 4].slice(0, size))
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, size))
      const p = new THREE.Points(geometry, new THREE.PointsMaterial({ vertexColors: true, ...m }))
      p.frustumCulled = false
      scene.add(p)
    }
    cloud(3, -1, { size: 0.2, color: 0xffe0a0 })
    cloud(4, 0.4, { size: 9, sizeAttenuation: false, transparent: true })
    return { scene, camera: camera([0, 0, 3]) }
  },
  // Depth to 3D's point cloud: the node's own point shader (copied from its node.ts), a wavy sheet
  // of points coloured by a picture (decoded, as the node sets uDecode for a raw canvas), and a
  // second sheet in the Color control's colour, scattered and swaying at a moment of its clock.
  depthPoints: () => {
    const vertexShader = `
uniform float uSize;
uniform float uScale;
uniform float uScatter;
uniform float uTime;
attribute vec2 aUv;
varying vec2 vUv;
vec3 hash3(vec2 p) {
  vec3 q = vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(419.2, 371.9)));
  return fract(sin(q) * 43758.5453) * 2.0 - 1.0;
}
void main() {
  vUv = aUv;
  vec3 p = position;
  if (uScatter > 0.0) {
    vec3 r = hash3(aUv * 911.0);
    float ph = uTime * (0.7 + 0.5 * r.x) + r.y * 6.2832;
    vec3 sway = vec3(sin(ph + p.y * 3.0), cos(ph * 0.8 + p.x * 3.0), sin(ph * 1.3 + r.z * 6.2832));
    p += (r * 0.6 + sway * 0.3 + vec3(0.0, 0.3, 0.0)) * uScatter;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uSize * (uScale / -mv.z);
  gl_Position = projectionMatrix * mv;
}`
    const fragmentShader = `
uniform sampler2D uMap;
uniform bool uHasMap;
uniform bool uDecode;
uniform vec3 uColor;
varying vec2 vUv;
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
void main() {
  vec2 c = gl_PointCoord - 0.5;
  if (dot(c, c) > 0.25) discard;
  vec3 col = uColor;
  if (uHasMap) {
    col = texture2D(uMap, vUv).rgb;
    if (uDecode) col = srgbToLinear(col);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`
    const picture = document.createElement('canvas')
    picture.width = picture.height = 32
    const g = picture.getContext('2d')!
    const grad = g.createLinearGradient(0, 0, 32, 32)
    grad.addColorStop(0, '#ff5a36')
    grad.addColorStop(0.5, '#ffe14d')
    grad.addColorStop(1, '#3a7bff')
    g.fillStyle = grad
    g.fillRect(0, 0, 32, 32)
    const map = new THREE.CanvasTexture(picture)
    const scene = scene3d('#07080c', false)
    const sheet = (x0: number, z: number, uniforms: Record<string, { value: unknown }>) => {
      const xyz: number[] = []
      const uv: number[] = []
      for (let j = 0; j < 24; j++) {
        for (let i = 0; i < 24; i++) {
          const u = i / 23
          const v = j / 23
          xyz.push(x0 + u * 1.4, v * 1.4 - 0.7, z + Math.sin(u * 6) * 0.15 + v * 0.3)
          uv.push(u, v)
        }
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
      geometry.setAttribute('aUv', new THREE.Float32BufferAttribute(uv, 2))
      const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms })
      const p = new THREE.Points(geometry, material)
      const size = new THREE.Vector2()
      p.onBeforeRender = (renderer) => {
        renderer.getDrawingBufferSize(size)
        material.uniforms.uScale.value = size.y / 2
      }
      scene.add(p)
    }
    const common = () => ({ uScale: { value: 300 }, uMap: { value: null as THREE.Texture | null } })
    sheet(-1.6, 0, { ...common(), uSize: { value: 0.03 }, uScatter: { value: 0 }, uTime: { value: 0 }, uHasMap: { value: true }, uDecode: { value: true }, uColor: { value: new THREE.Color('#9ad7ff') } })
    sheet(0.2, -0.4, { ...common(), uSize: { value: 0.025 }, uScatter: { value: 0.35 }, uTime: { value: 1.7 }, uHasMap: { value: false }, uDecode: { value: false }, uColor: { value: new THREE.Color('#9ad7ff') } })
    ;(scene.children.find((o) => (o as THREE.Points).isPoints) as THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>).material.uniforms.uMap.value = map
    return { scene, camera: camera([0, 0.2, 3.2]), picture }
  },
  // A VRM's toon materials (three-vrm's MToon shader): its shade colour with a shifted, softened
  // edge under a sun, a lamp and a spotlight, each casting a shadow into the shading; every map at once,
  // turned and scrolled UVs with a mask, a rim, a matcap and an emissive that glows; a cut-out one.
  toon: () => {
    const { picture, map } = toonPicture()
    const srgb = THREE.SRGBColorSpace
    const scene = scene3d('#26303c', true)
    const ball = () => arrays(new THREE.SphereGeometry(0.62, 32, 20))
    const plain = toon({
      color: new THREE.Color(1, 0.75, 0.6), shadeColorFactor: new THREE.Color(0.55, 0.2, 0.3),
      shadingShiftFactor: -0.1, shadingToonyFactor: 0.6,
      parametricRimColorFactor: new THREE.Color(0.2, 0.5, 0.9), parametricRimFresnelPowerFactor: 3, parametricRimLiftFactor: 0.1, rimLightingMixFactor: 0.4,
    })
    const all = toon({
      map: map(srgb, (t) => t.repeat.set(2, 1)), shadeColorFactor: new THREE.Color(0.5, 0.5, 0.7), shadeMultiplyTexture: map(srgb, (t) => t.offset.set(0.25, 0.5)),
      shadingShiftTexture: map(THREE.NoColorSpace), shadingShiftTextureScale: 0.5, shadingShiftFactor: -0.2, shadingToonyFactor: 0.8,
      normalMap: map(THREE.NoColorSpace), normalScale: new THREE.Vector2(0.4, 0.4),
      matcapTexture: map(srgb), matcapFactor: new THREE.Color(0.25, 0.25, 0.25),
      parametricRimColorFactor: new THREE.Color(0.8, 0.6, 0.2), rimMultiplyTexture: map(srgb), rimLightingMixFactor: 1,
      emissive: new THREE.Color(0.2, 0.05, 0.1), emissiveIntensity: 1.5, emissiveMap: map(srgb, (t) => (t.rotation = 0.6)),
      uvAnimationMaskTexture: map(THREE.NoColorSpace), uvAnimationScrollXSpeedFactor: 0.3, uvAnimationScrollYSpeedFactor: -0.2, uvAnimationRotationSpeedFactor: 0.8,
    })
    const cut = toon({ map: map(srgb), shadeColorFactor: new THREE.Color(0.4, 0.4, 0.4), side: THREE.DoubleSide, opacity: 0.9, alphaTest: 0.5 })
    scene.add(mesh(ball(), plain, [-1.15, 0.35, 0]), mesh(ball(), all, [0.3, 0.45, 0]))
    const open = mesh(arrays(new THREE.CylinderGeometry(0.4, 0.4, 0.8, 24, 1, true)), cut, [1.45, 0.1, 0.3])
    open.rotation.set(0.6, 0.3, 0.2)
    const floor = mesh(arrays(new THREE.PlaneGeometry(6, 4)), toon({ color: new THREE.Color(0.7, 0.75, 0.8), shadeColorFactor: new THREE.Color(0.25, 0.25, 0.5) }), [0, -0.7, 0])
    floor.rotation.x = -Math.PI / 2
    const lamp = new THREE.PointLight(0xffc080, 6, 0, 2)
    lamp.position.set(-0.4, 1.8, 1.4)
    const spot = new THREE.SpotLight(0x80a0ff, 12, 0, 0.5, 0.3, 2)
    spot.position.set(2.5, 2, 2)
    spot.target.position.set(0.8, 0, 0)
    scene.add(open, floor, lamp, spot, spot.target, new THREE.AmbientLight(0xffffff, 0.35), new THREE.HemisphereLight(0x8090ff, 0x806040, 0.4))
    scene.add(r().createDirectionalLight(0xffffff, 1.8, [2.5, 4, 3], true))
    return { scene, camera: camera([0, 0.9, 3.8]), picture }
  },
  // Their outlines: as wide in the world, as wide on the screen, thinned by a map, mixed with the light;
  // round a skinned, morphed body; round one with no UVs; and behind a see-through surface.
  'toon-outlines': () => {
    const { picture, map } = toonPicture()
    const scene = scene3d('#c8d4e0', true)
    const { WorldCoordinates, ScreenCoordinates } = MToonMaterialOutlineWidthMode
    const knot = () => arrays(new THREE.TorusKnotGeometry(0.34, 0.12, 96, 16))
    const line = (o: MToonMaterialParameters) => toon({ color: new THREE.Color(0.9, 0.7, 0.5), shadeColorFactor: new THREE.Color(0.5, 0.3, 0.4), ...o })
    const world = outlined(mesh(knot(), new THREE.Material(), [-1.2, 0.6, 0]), line({ outlineWidthMode: WorldCoordinates, outlineWidthFactor: 0.03, outlineColorFactor: new THREE.Color(0.1, 0.05, 0.2), outlineLightingMixFactor: 0 }))
    world.scale.set(1.2, 1, 0.8)
    const screen = outlined(mesh(knot(), new THREE.Material(), [0.1, 0.65, -1]), line({ outlineWidthMode: ScreenCoordinates, outlineWidthFactor: 0.02, outlineColorFactor: new THREE.Color(0.9, 0.2, 0.3), outlineLightingMixFactor: 0.7 }))
    const thinned = outlined(mesh(arrays(new THREE.SphereGeometry(0.45, 32, 20)), new THREE.Material(), [1.3, 0.6, 0]), line({ outlineWidthMode: WorldCoordinates, outlineWidthFactor: 0.12, outlineWidthMultiplyTexture: map(THREE.NoColorSpace), outlineColorFactor: new THREE.Color(0.2, 0.3, 0.7), outlineLightingMixFactor: 1 }))
    const bare = arrays(new THREE.SphereGeometry(0.4, 24, 16))
    bare.deleteAttribute('uv')
    const noUv = outlined(mesh(bare, new THREE.Material(), [1.25, -0.6, 0.2]), line({ outlineWidthMode: ScreenCoordinates, outlineWidthFactor: 0.01, outlineColorFactor: new THREE.Color(0, 0, 0) }))
    const seen = outlined(mesh(knot(), new THREE.Material(), [-1.2, -0.6, 0.2]), line({ transparent: true, opacity: 0.6, outlineWidthMode: WorldCoordinates, outlineWidthFactor: 0.02, outlineColorFactor: new THREE.Color(0.1, 0.3, 0.1) }))
    // A bent, swollen post on three bones.
    const post = arrays(new THREE.CylinderGeometry(0.2, 0.2, 1, 12, 8))
    const at = post.getAttribute('position')
    const [joints, weights, swell, lean] = [4, 4, 3, 3].map((n) => new Float32Array(at.count * n))
    for (let i = 0; i < at.count; i++) {
      const y = at.getY(i) + 0.5
      joints.set([0, 1, 0, 0], i * 4)
      weights.set([1 - y, y, 0, 0], i * 4)
      if (y > 0.6) swell.set([at.getX(i) * 0.7, 0.05, at.getZ(i) * 0.7], i * 3)
      lean.set([0, 0.2, 0.1], i * 3)
    }
    post.setAttribute('skinIndex', new THREE.BufferAttribute(joints, 4))
    post.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4))
    post.morphAttributes = { position: [new THREE.BufferAttribute(swell, 3)], normal: [new THREE.BufferAttribute(lean, 3)] }
    post.morphTargetsRelative = true
    const bones = [new THREE.Bone(), new THREE.Bone()]
    bones[0].position.set(0, -1.1, 0.3)
    bones[1].position.y = 1
    bones[0].add(bones[1])
    bones[0].updateMatrixWorld(true)
    const body = new THREE.SkinnedMesh(post, new THREE.Material())
    body.position.set(0, -0.6, 0.3)
    body.castShadow = body.receiveShadow = true
    body.morphTargetInfluences = [0.8]
    body.updateMatrixWorld(true)
    outlined(body, line({ outlineWidthMode: WorldCoordinates, outlineWidthFactor: 0.03, outlineColorFactor: new THREE.Color(0.4, 0.1, 0.4) }))
    body.bind(new THREE.Skeleton(bones), body.matrixWorld)
    bones[1].rotation.set(0.2, 0.4, 0.9)
    const wall = mesh(arrays(new THREE.PlaneGeometry(7, 5)), toon({ color: new THREE.Color(0.8, 0.8, 0.7), shadeColorFactor: new THREE.Color(0.4, 0.4, 0.5) }), [0, 0, -1.8])
    scene.add(world, screen, thinned, noUv, seen, bones[0], body, wall)
    scene.add(new THREE.AmbientLight(0xffffff, 0.5), r().createDirectionalLight(0xffffff, 2, [2, 3, 5], true))
    return { scene, camera: camera([0, 0, 3.8]), picture }
  },
  // Models as three.js's other loaders make them, their clips part-way: an OBJ (Phong, vertex colours, lines and
  // points), an FBX (Phong and Lambert on one skinned, morphing mesh; a curve; its own lights) and a USD stage
  // (every shape it knows, a skinned leg, a turned map).
  // Transparent and double sided, at full opacity (so no blending shows): a knot that writes no depth, its front faces
  // over its back ones only if those were drawn first; a panel from behind, whose normal map leans the other way
  // there; the same two in one pass. A plain bumpy ball beside them, its bump map moved and scaled.
  twoSided: () => {
    const { picture, map } = toonPicture()
    const scene = scene3d('#26303c', true)
    const look = (set: THREE.MeshStandardMaterialParameters) =>
      new THREE.MeshStandardMaterial({ roughness: 0.6, transparent: true, side: THREE.DoubleSide, ...set })
    const knot = new THREE.BufferGeometry().copy(new THREE.TorusKnotGeometry(0.45, 0.16, 48, 10))
    const panel = new THREE.PlaneGeometry(0.9, 0.9)
    for (const [y, forceSinglePass] of [[0.75, false], [-0.75, true]] as const) {
      scene.add(mesh(knot, look({ color: 0xe89050, depthWrite: false, forceSinglePass }), [-1.2, y, 0]))
      const back = mesh(panel, look({ color: 0xffffff, normalMap: map(''), normalScale: new THREE.Vector2(0.8, 0.8), forceSinglePass }), [0.15, y, 0])
      back.rotation.y = Math.PI + 0.5
      scene.add(back)
    }
    const bumps = map('', (t) => {
      t.repeat.set(3, 2)
      t.offset.set(0.2, 0.1)
    })
    scene.add(mesh(new THREE.SphereGeometry(0.6, 32, 20), new THREE.MeshStandardMaterial({ color: 0x70b0e0, roughness: 0.5, bumpMap: bumps, bumpScale: 6 }), [1.4, 0, 0]))
    scene.add(new THREE.AmbientLight(0xffffff, 0.3), r().createDirectionalLight(0xffffff, 2, [2, 3, 4], false))
    return { scene, camera: camera([0, 0, 3.6]), picture }
  },
  // Light maps on each kind of material that has one, one moved and repeated, and toon steps from a gradient map.
  bakedAndToon: () => {
    const { picture, map } = toonPicture()
    const scene = scene3d('#26303c', true)
    const ball = new THREE.SphereGeometry(0.55, 32, 20)
    const baked = map('srgb', (t) => (t.flipY = true))
    const moved = map('srgb', (t) => {
      t.repeat.set(2, 3)
      t.offset.set(0.2, 0.1)
    })
    const steps = map('', (t) => {
      t.flipY = true
      t.minFilter = t.magFilter = THREE.NearestFilter
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
      t.generateMipmaps = false
    })
    const looks = [
      new THREE.MeshStandardMaterial({ color: 0xffffff, lightMap: baked, lightMapIntensity: 2 }),
      new THREE.MeshLambertMaterial({ color: 0xffc080, lightMap: moved }),
      new THREE.MeshBasicMaterial({ color: 0xffffff, lightMap: baked, lightMapIntensity: 3 }),
      new THREE.MeshPhongMaterial({ color: 0x80c0ff, lightMap: moved, lightMapIntensity: 1.5 }),
      new THREE.MeshToonMaterial({ color: 0xf0a050, gradientMap: steps }),
      new THREE.MeshToonMaterial({ color: 0x50c0a0, gradientMap: steps, lightMap: baked }),
    ]
    looks.forEach((m, i) => scene.add(mesh(ball, m, [(i % 3) * 1.3 - 1.3, i < 3 ? 0.65 : -0.65, 0])))
    scene.add(new THREE.AmbientLight(0xffffff, 0.2), r().createDirectionalLight(0xffffff, 2, [2, 3, 4], false))
    return { scene, camera: camera([0, 0, 3.6]), picture }
  },
  objModel: () => modelled(MODELS!.obj),
  fbxModel: () => modelled(MODELS!.fbx, 0.25, [0.3, 1.5, 6]),
  usdModel: () => modelled(MODELS!.usd, 0.7, [0.4, 1.4, 4]),
  clear: () => {
    const scene = scene3d(null, false)
    scene.add(mesh(new THREE.BoxGeometry(1, 1, 1), material({ type: 'standard', color: 0xff8844 })))
    const glass = mesh(new THREE.PlaneGeometry(1.6, 1.6), material({ type: 'standard', color: 0x88ccff, opacity: 0.5, transparent: true }), [0.3, 0, 1])
    scene.add(glass)
    return { scene, camera: camera([0.5, 0.8, 3.5]) }
  },
}

/** three.js's OBJ, FBX and USD models of `tests/helpers/modelFiles.ts`, once a case needs them. */
let MODELS: Record<'obj' | 'fbx' | 'usd', THREE.Group> | null = null
async function loadModels(): Promise<typeof MODELS> {
  const [{ OBJLoader }, { FBXLoader }, { USDLoader }] = await Promise.all([
    import('three/examples/jsm/loaders/OBJLoader.js'),
    import('three/examples/jsm/loaders/FBXLoader.js'),
    import('three/examples/jsm/loaders/USDLoader.js'),
  ])
  const stage = usdz()
  return {
    obj: new OBJLoader().parse(OBJ),
    fbx: new FBXLoader().parse(binaryFbx(fbx()).buffer as ArrayBuffer, '/'),
    // (its textures are set up as their pictures land)
    usd: await new Promise<THREE.Group>((done, fail) => new USDLoader().parse(stage.slice().buffer as ArrayBuffer, '/', done, fail)),
  }
}

/** `model` in a lit scene, its clips `at` seconds in, its maps showing the shared picture. */
function modelled(model: THREE.Group, at?: number, eye: [number, number, number] = [0.5, 1.5, 5]): Case {
  const { picture } = toonPicture()
  // (three.c has no light of this kind)
  for (const o of model.getObjectsByProperty('isRectAreaLight', true)) o.removeFromParent()
  model.traverse((o) => {
    o.castShadow = o.receiveShadow = !!(o as THREE.Mesh).isMesh
    for (const m of [(o as THREE.Mesh).material ?? []].flat()) {
      for (const v of Object.values(m)) {
        if (!(v instanceof THREE.Texture)) continue
        v.image = picture
        v.needsUpdate = true
      }
    }
  })
  if (at !== undefined) {
    const mixer = new THREE.AnimationMixer(model)
    for (const clip of model.animations) mixer.clipAction(clip).play()
    mixer.update(at)
  }
  const scene = scene3d('#26303c', true)
  scene.add(model, new THREE.AmbientLight(0xffffff, 0.4), r().createDirectionalLight(0xffffff, 1.6, [2, 4, 5], true))
  return { scene, camera: camera(eye, [0.3, 1, 0]), picture }
}

export async function run(url = 'http://127.0.0.1:5298', only?: string[]): Promise<Record<string, string>> {
  const put = async (name: string, body: BodyInit) => {
    const res = await fetch(`${url}/put?name=${encodeURIComponent(name)}`, { method: 'POST', body })
    if (!res.ok) throw new Error(`receiver: ${name}: ${res.status}`)
  }
  const renderer = r()
  const webgl = renderer.getRenderer()
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const copy = canvas.getContext('2d', { willReadFrequently: true })!
  const report: Record<string, string> = {}
  for (const [name, make] of Object.entries(CASES)) {
    if (only && !only.includes(name)) continue
    if (name === 'particles') Q ??= await import('three.quarks')
    if (name.endsWith('Model')) MODELS ??= await loadModels()
    if (/splats$/i.test(name) && !SPARK) {
      const lib = await import('@sparkjsdev/spark')
      const galaxy = new lib.SplatMesh({ url: '/samples/galaxy.spz' })
      const shiny = new lib.SplatMesh({ fileBytes: shinySplats(), fileName: 'shiny.ply' })
      await Promise.all([galaxy.initialized, shiny.initialized])
      SPARK = { lib, galaxy, shiny }
    }
    const c = make()
    if (c.settle) {
      // Spark sorts in a worker and draws the last finished sort: draw until it has caught up.
      for (let i = 0; i < 30; i++) {
        renderer.renderToCanvas(c.scene, c.camera, WIDTH, HEIGHT)
        await new Promise((res) => setTimeout(res, 50))
      }
    }
    const env = c.env ? new EnvironmentState(webgl) : null
    if (env) env.apply(c.scene, readEnv((id) => c.env![id]), performance.now())
    // An HDRI loads in the background: applied again until it has landed and been built.
    for (let i = 0; env && c.hdr && i < 40; i++) {
      await new Promise((res) => setTimeout(res, 50))
      env.apply(c.scene, readEnv((id) => c.env![id]), performance.now())
    }
    webgl.toneMapping = c.toneMapping ?? THREE.NoToneMapping
    webgl.toneMappingExposure = c.exposure ?? 1
    if (c.fx) {
      // As Render 3D draws with its effects on.
      const post = new PostFx(webgl)
      const s = readPostFx((id) => c.fx![id])
      renderer.renderToCanvas(c.scene, c.camera, WIDTH, HEIGHT, () => post.render(c.scene, c.camera, WIDTH, HEIGHT, s))
      post.dispose()
    } else renderer.renderToCanvas(c.scene, c.camera, WIDTH, HEIGHT)
    let shown = renderer.getCanvas()
    const depth = c.depth === undefined ? null : new DepthPicture(renderer)
    if (depth) shown = depth.draw(c.scene, c.camera, WIDTH, HEIGHT, c.depth!)
    // As Render 3D copies the draw into its own canvas (`clearRect`, `drawImage`), which three
    // then uploads: the canvas's colours un-premultiplied. Rows bottom first, as a texture holds them.
    copy.clearRect(0, 0, WIDTH, HEIGHT)
    copy.drawImage(shown, 0, 0)
    depth?.dispose()
    const top = copy.getImageData(0, 0, WIDTH, HEIGHT).data
    const px = new Uint8Array(WIDTH * HEIGHT * 4)
    for (let y = 0; y < HEIGHT; y++) px.set(top.subarray((HEIGHT - 1 - y) * WIDTH * 4, (HEIGHT - y) * WIDTH * 4), y * WIDTH * 4)
    // The SparkRenderer is put in the scene by the draw (the app's hook); a store never holds it.
    const spark = c.scene.getObjectByName('spark-renderer')
    if (spark) c.scene.remove(spark)
    const ids = new ThreeIds()
    const scene = describeThree(c.scene, ids, enc)
    // A splat object's splats, kept whole as the native store keeps them (`buffers`).
    const splatData: Record<string, unknown>[] = []
    c.scene.traverse((o) => {
      const m = o as THREE.Object3D & { forEachSplat?: (f: (i: number, c: THREE.Vector3, s: THREE.Vector3, q: THREE.Quaternion, a: number, col: THREE.Color) => void) => void; numSplats?: number }
      if (typeof m.numSplats !== 'number' || !m.forEachSplat) return
      const out: number[] = []
      m.forEachSplat((_i, ce, sc, q, a, col) => out.push(ce.x, ce.y, ce.z, sc.x, sc.y, sc.z, q.x, q.y, q.z, q.w, col.r, col.g, col.b, a))
      splatData.push({ splats: out, ...harmonics(o as SplatMesh) })
    })
    // A native host draws the copies, so their matrices and colours are written out whole (the
    // vector files hash long arrays): the scene's instanced meshes in order, as the walk meets them.
    const copies: THREE.InstancedMesh[] = []
    const plain: THREE.BufferGeometry[] = []
    const batches: THREE.InstancedBufferGeometry[] = []
    c.scene.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) copies.push(o as THREE.InstancedMesh)
      const g = (o as THREE.Mesh).geometry as (THREE.BufferGeometry & { parameters?: unknown }) | undefined
      if ((o as THREE.Mesh).isMesh && g && (g as THREE.InstancedBufferGeometry).isInstancedBufferGeometry) batches.push(g as THREE.InstancedBufferGeometry)
      else if (((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) && g && !g.parameters) plain.push(g)
    })
    const whole = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(whole)
      else if (x && typeof x === 'object') {
        const o = x as Record<string, unknown>
        if (c.picture && o.kind === 'CanvasTexture') o.image = { $handle: `texture#px-${name}` }
        // A Texture of the picture stands for a glTF's decoded bitmap, or, flipped, for another model's `<img>`.
        if (c.picture && o.kind === 'Texture') o.image = { $handle: o.flipY ? 'image#1' : 'bitmap#1' }
        if (o.splats && typeof o.splats === 'object' && !Array.isArray(o.splats)) o.buffers = splatData.shift()
        if ('instanceMatrix' in o) {
          const m = copies.shift()!
          o.instanceMatrix = Array.from(m.instanceMatrix.array)
          if (m.instanceColor) o.instanceColor = Array.from(m.instanceColor.array)
        }
        if (o.kind === 'InstancedBufferGeometry') {
          // A quarks batch's instance buffer, kept whole as the native store keeps it.
          const g = batches.shift()!
          o.buffers = { instance: Array.from((g.getAttribute('offset') as THREE.InterleavedBufferAttribute).data.array as Float32Array) }
          return
        }
        if (o.attributes && typeof o.attributes === 'object' && o.kind === 'BufferGeometry') {
          // A geometry made of its arrays (no parameters to build it from), written whole.
          const g = plain.shift()!
          const attrs = o.attributes as Record<string, { array: unknown }>
          for (const [k, a] of Object.entries(g.attributes)) if (attrs[k]) attrs[k].array = Array.from((a as THREE.BufferAttribute).array)
          if (g.index) o.index = Array.from(g.index.array)
          const morphs = (o.morphAttributes ?? {}) as Record<string, { array: unknown }[]>
          for (const [k, list] of Object.entries(morphs)) list.forEach((m, i) => (m.array = Array.from(g.morphAttributes[k][i].array)))
          return
        }
        Object.values(o).forEach(whole)
      }
    }
    whole(scene)
    // Instances 3D's mark on its material, as the native store keeps it.
    if (c.glow) {
      const mark = (x: unknown): void => {
        if (Array.isArray(x)) x.forEach(mark)
        else if (x && typeof x === 'object') {
          const o = x as Record<string, unknown>
          if (o.kind === 'MeshStandardMaterial') o.instanceGlow = true
          Object.values(o).forEach(mark)
        }
      }
      mark(scene)
    }
    const json = {
      size: [WIDTH, HEIGHT],
      toneMapping: webgl.toneMapping,
      exposure: webgl.toneMappingExposure,
      scene,
      camera: describeThree(c.camera, ids, enc),
      env: c.env ?? null,
      fx: c.fx ?? null,
      depth: c.depth ?? null,
      picture: c.picture ? [c.picture.width, c.picture.height] : null,
    }
    if (c.picture) {
      const p = c.picture
      const rows = p.getContext('2d')!.getImageData(0, 0, p.width, p.height).data
      const up = new Uint8Array(rows.length)
      for (let y = 0; y < p.height; y++) up.set(rows.subarray((p.height - 1 - y) * p.width * 4, (p.height - y) * p.width * 4), y * p.width * 4)
      await put(`${name}.picture.rgba`, up)
    }
    if (c.hdr) await put(`${name}.hdr`, c.hdr)
    await put(`${name}.rgba`, px)
    await put(`${name}.json`, JSON.stringify(json))
    report[name] = env ? `ok (${env.status})` : 'ok'
  }
  webgl.toneMapping = THREE.NoToneMapping
  webgl.toneMappingExposure = 1
  return report
}
