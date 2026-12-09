import * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { downloadBlob } from '@/utils/download'
import type { Cloud, Mesh } from '@hackbuild/depth-mesh'
import { convertToThreeTexture } from '../shared'
import { markLive } from '../liveObjects'
import { depthMeshCore } from './core'
import {
  cloudFrame,
  cloudUvs,
  pointColors,
  readDepth,
  reliefUvs,
  sizeText,
  type DepthMap,
} from './build'

/**
 * Depth to 3D (parity plan 5.9): a depth map (Depth Estimation's Depth Data) as a point cloud or
 * a closed relief solid, through `@hackbuild/depth-mesh`. The cloud is unprojected through a
 * pinhole camera, so it has the perspective of the photo; Color paints each point with its own
 * pixel on the GPU, so a live camera colours it every frame while the depth updates at the
 * model's pace. The relief is a printable solid in millimetres; Export saves it as STL (the cloud
 * as PLY).
 *
 * Heightfield 3D already lifts a grid by a texture on the GPU; this node is for the perspective
 * cloud and for something to print. Scatter breaks the cloud into drifting particles on the GPU (no
 * rebuild), so a beat or the bass wired into it bursts the shape apart and lets it fall back.
 */

const POINT_VERTEX = /* glsl */ `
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
    // Each point its own way out (from its pixel), swaying on its own clock, drifting up a little.
    vec3 r = hash3(aUv * 911.0);
    float ph = uTime * (0.7 + 0.5 * r.x) + r.y * 6.2832;
    vec3 sway = vec3(sin(ph + p.y * 3.0), cos(ph * 0.8 + p.x * 3.0), sin(ph * 1.3 + r.z * 6.2832));
    p += (r * 0.6 + sway * 0.3 + vec3(0.0, 0.3, 0.0)) * uScatter;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uSize * (uScale / -mv.z);
  gl_Position = projectionMatrix * mv;
}`

const POINT_FRAGMENT = /* glsl */ `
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

interface DepthMeshState {
  group: THREE.Group
  points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  relief: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  /** The depth array and the settings the shape was last built from. */
  builtFrom: unknown
  key: string
  /** Bumped per relief build: a slower one finishing after a newer one is dropped. */
  gen: number
  disposed: boolean
  cloud: Cloud | null
  cloudUv: Float32Array | null
  /** The depth map's size the cloud came from, for sampling its colours on export. */
  cloudSize: [number, number]
  /** What the Color picture is drawn from (a video or canvas), for a coloured PLY. */
  colorImage: CanvasImageSource | null
  mesh: Mesh | null
  count: number
  status: string
  /** An opaque picture the size of the depth map: `photoRelief` reads its size and coverage. */
  opaque: { width: number; height: number; data: Uint8ClampedArray } | null
  /** The Print Width the relief on show was made at, mm (0 before the first): Size scales it. */
  reliefWidth: number
}

export const depthMeshStates = defineNodeState<DepthMeshState>({
  label: 'depth-mesh-3d',
  dispose: (st) => {
    st.disposed = true
    st.group.parent?.remove(st.group)
    st.points.geometry.dispose()
    st.points.material.dispose()
    st.relief.geometry.dispose()
    st.relief.material.dispose()
    st.cloud = null
    st.mesh = null
    st.colorImage = null
  },
})

function create(): DepthMeshState {
  const material = new THREE.ShaderMaterial({
    vertexShader: POINT_VERTEX,
    fragmentShader: POINT_FRAGMENT,
    uniforms: {
      uSize: { value: 0.02 },
      uScale: { value: 300 },
      uScatter: { value: 0 },
      uTime: { value: 0 },
      uMap: { value: null },
      uHasMap: { value: false },
      uDecode: { value: false },
      uColor: { value: new THREE.Color('#9ad7ff') },
    },
  })
  const points = new THREE.Points(new THREE.BufferGeometry(), material)
  const size = new THREE.Vector2()
  // three's own point size rule (Points 3D's): world size times half the drawing height over depth.
  points.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(size)
    material.uniforms.uScale.value = size.y / 2
  }
  const relief = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshStandardMaterial({ color: '#d8d2c4', roughness: 0.8, flatShading: true })
  )
  relief.castShadow = true
  relief.receiveShadow = true
  // Live: rebuilt as the depth map moves, so Group 3D holds it, not a copy.
  const group = markLive(new THREE.Group())
  group.add(points)
  return {
    group,
    points,
    relief,
    builtFrom: null,
    key: '',
    gen: 0,
    disposed: false,
    cloud: null,
    cloudUv: null,
    cloudSize: [0, 0],
    colorImage: null,
    mesh: null,
    count: 0,
    status: '',
    opaque: null,
    reliefWidth: 0,
  }
}

/** Put `geometry` on `obj`, freeing the old one's GPU buffers. */
function swapGeometry(obj: THREE.Points | THREE.Mesh, geometry: THREE.BufferGeometry): void {
  const old = obj.geometry
  obj.geometry = geometry
  old.dispose()
}

type Core = NonNullable<ReturnType<typeof depthMeshCore.get>>

/** Size, in scene units: it only scales the shape, so it can move every frame. */
function sizeOf(ctx: ExecutionContext): number {
  const wiredSize = ctx.inputs.get('size')
  return Math.max(
    0.001,
    typeof wiredSize === 'number' && Number.isFinite(wiredSize) ? wiredSize : ctx.num('size', 2)
  )
}

/** The controls that shape the geometry, clamped; a change to any of them rebuilds it. */
function settings(ctx: ExecutionContext) {
  return {
    mode: ctx.str('mode', 'cloud') === 'relief' ? ('relief' as const) : ('cloud' as const),
    cut: Math.min(0.99, Math.max(0, ctx.num('cut', 0.15))),
    stride: Math.round(Math.min(8, Math.max(1, ctx.num('detail', 2)))),
    depth: ctx.num('depth', 1),
    fov: ctx.num('fov', 60),
    printWidth: Math.max(1, ctx.num('printWidth', 60)),
    reliefHeight: Math.max(0.1, ctx.num('reliefHeight', 4)),
    base: Math.max(0, ctx.num('base', 0.6)),
    smooth: Math.max(0, ctx.num('smooth', 0.5)),
    cells: Math.round(Math.min(400, Math.max(8, ctx.num('cells', 160)))),
    invert: ctx.bool('invert', false),
  }
}
type Settings = ReturnType<typeof settings>

function buildCloud(st: DepthMeshState, d: DepthMap, s: Settings, core: Core): void {
  const f = cloudFrame(d.width, s.fov, s.depth, 1)
  const cloud = core.dm.cloud(d.data, d.width, d.height, {
    near: f.near,
    far: f.far,
    focal: f.focal,
    stride: s.stride,
    dmin: s.cut,
  })
  const uv = cloudUvs(cloud.positions, cloud.count, d.width, d.height, f.focal)
  const pos = new Float32Array(cloud.positions)
  for (let i = 0; i < cloud.count; i++) pos[i * 3 + 2] += f.zMid
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2))
  swapGeometry(st.points, g)
  st.cloud = cloud
  st.cloudUv = uv
  st.cloudSize = [d.width, d.height]
  st.count = cloud.count
  st.status = cloud.count
    ? `${cloud.count.toLocaleString()} points`
    : 'No points: lower Cut Background'
}

function buildRelief(st: DepthMeshState, d: DepthMap, s: Settings, core: Core): void {
  const printWidth = s.printWidth
  const opts = {
    source: 'depth' as const,
    depth: { width: d.width, height: d.height, data: d.data },
    cells: s.cells,
    width: printWidth,
    height: s.reliefHeight,
    base: s.base,
    bgcut: s.cut,
    smooth: s.smooth,
    invert: s.invert,
  }
  if (!st.opaque || st.opaque.width !== d.width || st.opaque.height !== d.height)
    st.opaque = {
      width: d.width,
      height: d.height,
      data: new Uint8ClampedArray(d.width * d.height * 4).fill(255),
    }
  const gen = ++st.gen
  core.mod
    .photoRelief(core.dm, st.opaque, opts)
    .then((r) => {
      if (st.disposed || gen !== st.gen) return
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(r.mesh.positions, 3))
      g.setAttribute(
        'uv',
        new THREE.BufferAttribute(reliefUvs(r.mesh.positions, r.cols, r.rows, r.px), 2)
      )
      g.setIndex(new THREE.BufferAttribute(r.mesh.indices, 1))
      swapGeometry(st.relief, g)
      st.reliefWidth = printWidth
      st.mesh = r.mesh
      st.count = r.mesh.indices.length / 3
      const warn = r.notes.find(([level]) => level === 'warn')
      st.status = warn ? warn[1] : `${st.count.toLocaleString()} triangles, ${printWidth} mm wide`
    })
    .catch((e: unknown) => {
      if (st.disposed || gen !== st.gen) return
      st.status = `Couldn't make the relief: ${e instanceof Error ? e.message : String(e)}`
    })
}

const definition: NodeDefinition = {
  id: 'depth-mesh-3d',
  name: 'Depth to 3D',
  version: '1.0.0',
  category: '3d',
  description: 'A depth map as a 3D point cloud, or as a relief you can 3D print (STL)',
  icon: 'mountain',
  platforms: ['web', 'electron'],
  inputs: [
    {
      id: 'depth',
      type: 'data',
      label: 'Depth',
      description: "Depth Estimation's Depth Data (nearer is brighter)",
    },
    {
      id: 'color',
      type: 'texture',
      label: 'Color',
      description: 'The picture the depth came from: paints the points or the relief',
    },
    { id: 'size', type: 'number', label: 'Size', description: 'Overrides the Size control' },
    {
      id: 'scatter',
      type: 'number',
      label: 'Scatter',
      description: 'Overrides the Scatter control: the bass or a beat bursts the cloud apart',
    },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    {
      id: 'count',
      type: 'number',
      label: 'Count',
      description: 'Points, or the relief’s triangles',
    },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    {
      id: 'mode',
      type: 'select',
      label: 'Shape',
      default: 'cloud',
      props: {
        options: [
          { value: 'cloud', label: 'Point Cloud' },
          { value: 'relief', label: 'Relief (to print)' },
        ],
      },
    },
    {
      id: 'size',
      type: 'number',
      label: 'Size',
      default: 2,
      description: 'About how wide it is in the scene',
      props: { min: 0.01, max: 1000, step: 0.1 },
    },
    {
      id: 'cut',
      type: 'slider',
      label: 'Cut Background',
      default: 0.15,
      description: 'Leaves out what is farther than this (0 keeps everything)',
      props: { min: 0, max: 0.95, step: 0.01 },
    },
    {
      id: 'detail',
      type: 'number',
      label: 'Every Nth Pixel',
      default: 2,
      description: 'A point for every Nth pixel: 1 is the most points',
      props: { min: 1, max: 8, step: 1 },
      when: { mode: 'cloud' },
    },
    {
      id: 'depth',
      type: 'slider',
      label: 'Depth',
      default: 1,
      description: 'How deep the cloud is, for its distance from the camera',
      props: { min: 0.05, max: 5, step: 0.05 },
      when: { mode: 'cloud' },
    },
    {
      id: 'fov',
      type: 'slider',
      label: 'Field of View',
      default: 60,
      description: "The camera's, in degrees: wider spreads the far points out",
      props: { min: 10, max: 150, step: 1 },
      when: { mode: 'cloud' },
    },
    {
      id: 'pointSize',
      type: 'slider',
      label: 'Point Size',
      default: 0.02,
      props: { min: 0.001, max: 0.3, step: 0.001 },
      when: { mode: 'cloud' },
    },
    {
      id: 'scatter',
      type: 'slider',
      label: 'Scatter',
      default: 0,
      description: 'Breaks the cloud into particles drifting this far out (0 holds it together)',
      props: { min: 0, max: 2, step: 0.01 },
      when: { mode: 'cloud' },
    },
    {
      id: 'printWidth',
      type: 'number',
      label: 'Print Width (mm)',
      default: 60,
      props: { min: 1, max: 1000, step: 1 },
      when: { mode: 'relief' },
    },
    {
      id: 'reliefHeight',
      type: 'number',
      label: 'Relief Height (mm)',
      default: 4,
      description: 'The nearest point, from the bed',
      props: { min: 0.1, max: 200, step: 0.1 },
      when: { mode: 'relief' },
    },
    {
      id: 'base',
      type: 'number',
      label: 'Base (mm)',
      default: 0.6,
      description: 'The farthest kept point, from the bed',
      props: { min: 0, max: 50, step: 0.1 },
      when: { mode: 'relief' },
    },
    {
      id: 'smooth',
      type: 'number',
      label: 'Smoothing (mm)',
      default: 0.5,
      props: { min: 0, max: 10, step: 0.1 },
      when: { mode: 'relief' },
    },
    {
      id: 'cells',
      type: 'number',
      label: 'Detail',
      default: 160,
      description: 'Cells across: more is finer and slower',
      props: { min: 8, max: 400, step: 1 },
      when: { mode: 'relief' },
    },
    {
      id: 'invert',
      type: 'toggle',
      label: 'Invert',
      default: false,
      description: 'Far things stand up instead (a mould)',
      when: { mode: 'relief' },
    },
    {
      id: 'colorHex',
      type: 'color',
      label: 'Color',
      default: '#9ad7ff',
      description: 'Without a Color picture',
    },
  ],
  ui: {
    rows: [
      {
        widgets: [
          { type: 'select', bind: 'mode', label: 'Shape' },
          { type: 'button', bind: 'export', label: 'Export' },
        ],
      },
      { widgets: [{ type: 'number', bind: 'size', label: 'Size' }] },
      { widgets: [{ type: 'slider', bind: 'cut', label: 'Cut Background' }] },
      {
        when: { mode: 'cloud' },
        widgets: [
          { type: 'number', bind: 'detail', label: 'Every Nth Pixel' },
          { type: 'slider', bind: 'pointSize', label: 'Point Size' },
        ],
      },
      {
        when: { mode: 'cloud' },
        widgets: [
          { type: 'slider', bind: 'depth', label: 'Depth' },
          { type: 'slider', bind: 'fov', label: 'Field of View' },
        ],
      },
      { when: { mode: 'cloud' }, widgets: [{ type: 'slider', bind: 'scatter', label: 'Scatter' }] },
      {
        when: { mode: 'relief' },
        widgets: [
          { type: 'number', bind: 'printWidth', label: 'Print Width (mm)' },
          { type: 'number', bind: 'reliefHeight', label: 'Relief Height (mm)' },
        ],
      },
      {
        when: { mode: 'relief' },
        widgets: [
          { type: 'number', bind: 'base', label: 'Base (mm)' },
          { type: 'number', bind: 'smooth', label: 'Smoothing (mm)' },
        ],
      },
      {
        when: { mode: 'relief' },
        widgets: [
          { type: 'number', bind: 'cells', label: 'Detail' },
          { type: 'toggle', bind: 'invert', label: 'Invert' },
        ],
      },
      { widgets: [{ type: 'color', bind: 'colorHex', label: 'Color' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: [
    'depth',
    'point cloud',
    'relief',
    '3d print',
    'stl',
    'ply',
    'lithophane',
    'mesh',
    'depth map',
    'depth anything',
    'photo to 3d',
    'scan',
    'particles',
    'vj',
    '3d',
  ],
  info: {
    overview:
      "Turns a depth map into 3D: wire Depth Estimation's Depth Data into Depth, and the picture it looked at into Color. Point Cloud unprojects every pixel through a camera, so the photo comes out with its own perspective, coloured pixel by pixel (a live camera keeps colouring it while the depth updates at the model's pace). Relief makes a closed solid in millimetres, nearer things standing up from a base, ready for a slicer: press Export for an STL (the point cloud exports as PLY). Out comes an object for Scene 3D.",
    tips: [
      'Cut Background drops the far wall behind a person; raise it until only they are left.',
      'Depth Estimation guesses relative depth, not distances: set Depth to taste.',
      'For a print, a still photo through Image Loader gives a steadier relief than a live camera.',
      'Relief Height is the nearest point and Base the farthest kept one, both from the bed.',
      'Wire the bass (Audio Analyzer, with some Release) into Scatter: the cloud bursts into particles on each kick and gathers again.',
    ],
    pairsWith: ['depth-estimation', 'webcam', 'image-loader', 'scene-3d', 'transform-3d'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const st = depthMeshStates.getOrCreate(ctx.nodeId, create)
  const s = settings(ctx)
  const out = new Map<string, unknown>([['object', st.group]])
  const shown = s.mode === 'relief' ? st.relief : st.points
  if (shown.parent !== st.group) {
    st.group.clear()
    st.group.add(shown)
  }
  // Size scales what is built, each frame. It was part of the rebuild key, so a Size moved by an
  // LFO or a fader rebuilt the whole shape every frame.
  const size = sizeOf(ctx)
  st.points.scale.setScalar(cloudFrame(1, s.fov, s.depth, size).scale)
  if (st.reliefWidth > 0) st.relief.scale.setScalar(size / st.reliefWidth)

  // Colour: a picture on the GPU (no read back), else the Color control.
  const tex = convertToThreeTexture(ctx.inputs.get('color'), `${ctx.nodeId}_color`, ctx.nodeId)
  const img = tex?.image as unknown
  st.colorImage = img instanceof HTMLVideoElement || img instanceof HTMLCanvasElement ? img : null
  const hex = ctx.str('colorHex', '#9ad7ff')
  const u = st.points.material.uniforms
  u.uMap.value = tex ?? null
  u.uHasMap.value = !!tex
  u.uDecode.value = !!tex && tex.colorSpace !== THREE.SRGBColorSpace
  u.uColor.value.set(hex)
  u.uSize.value = Math.max(0.0001, ctx.num('pointSize', 0.02))
  const wiredScatter = ctx.inputs.get('scatter')
  const scatter =
    typeof wiredScatter === 'number' && Number.isFinite(wiredScatter) ? wiredScatter : ctx.num('scatter', 0)
  u.uScatter.value = Math.min(10, Math.max(0, scatter))
  u.uTime.value = ctx.totalTime % 3600
  const rm = st.relief.material
  if (rm.map !== (tex ?? null)) {
    rm.map = tex ?? null
    rm.needsUpdate = true
  }
  rm.color.set(tex ? '#ffffff' : hex)

  const core = depthMeshCore.get()
  if (!core) {
    const why = depthMeshCore.error()
    if (why) out.set('_error', why)
    out.set('count', 0)
    out.set('status', why ?? 'Loading…')
    return out
  }

  // A new depth result is a new data array (Depth Estimation wraps the same one every frame), so
  // the map is read and normalised only when it or a setting changes.
  const raw = ctx.inputs.get('depth')
  const source = raw && typeof raw === 'object' ? (raw as { data?: unknown }).data : undefined
  const key = JSON.stringify(s)
  if (source && (source !== st.builtFrom || key !== st.key)) {
    const d = readDepth(raw)
    if (d) {
      st.builtFrom = source
      st.key = key
      if (s.mode === 'cloud') buildCloud(st, d, s, core)
      else {
        if (!st.mesh) st.status = 'Making the relief…'
        buildRelief(st, d, s, core)
      }
    }
  } else if (!source && !st.builtFrom) {
    st.status = "Wire Depth Estimation's Depth Data into Depth"
  }

  out.set(
    'count',
    s.mode === 'relief' ? (st.mesh ? st.mesh.indices.length / 3 : 0) : (st.cloud?.count ?? 0)
  )
  out.set('status', st.status)
  return out
}

/** The cloud's colours from the Color picture as it is now, read once on export. */
function colorsFor(st: DepthMeshState): Float32Array | null {
  const [w, h] = st.cloudSize
  if (!st.colorImage || !st.cloud || !st.cloudUv || w < 1 || h < 1) return null
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return null
  try {
    g.drawImage(st.colorImage, 0, 0, w, h)
    return pointColors(g.getImageData(0, 0, w, h).data, w, h, st.cloudUv, st.cloud.count)
  } catch {
    return null // a picture from another site without CORS can't be read: the PLY goes without
  }
}

/** Save what the node shows: the relief as STL, the cloud as PLY. */
function exportShape(nodeId: string, controls?: Readonly<Record<string, unknown>>): string {
  const st = depthMeshStates.get(nodeId)
  const core = depthMeshCore.get()
  if (!st || !core) return 'Nothing to export yet: play the flow'
  const relief = (controls?.mode ?? 'cloud') === 'relief'
  if (relief) {
    if (!st.mesh) return 'No relief yet'
    const bytes = core.mod.toStl(st.mesh)
    downloadBlob(new Blob([bytes as BlobPart], { type: 'model/stl' }), 'depth-relief.stl')
    return `Saved depth-relief.stl (${sizeText(bytes.length)})`
  }
  if (!st.cloud || !st.cloud.count || !st.cloudUv) return 'No points yet'
  const bytes = core.mod.cloudToPly(st.cloud, colorsFor(st) ?? undefined)
  downloadBlob(
    new Blob([bytes as BlobPart], { type: 'application/octet-stream' }),
    'depth-cloud.ply'
  )
  return `Saved depth-cloud.ply (${sizeText(bytes.length)})`
}

export default defineNode({ definition, executor, actions: { export: exportShape } })
