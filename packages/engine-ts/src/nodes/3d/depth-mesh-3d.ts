import * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { takePress } from '@/engine/nodePresses'
import { defineNodeState } from '@/engine/nodeState'
import { downloadBlob } from '@/utils/download'
import type { Cloud, Mesh } from '@hackbuild/depth-mesh'
import { convertToThreeTexture } from '../../shared/3d/shared'
import { markLive } from '../../shared/3d/liveObjects'
import { cloudMaterial, cloudPoints } from '@/registry/3d/depth-mesh-3d/cloud'
import { depthMeshCore } from './depth-mesh-3d/core'
import {
  cloudFrame,
  cloudUvs,
  pointColors,
  readDepth,
  reliefUvs,
  type DepthMap,
} from './depth-mesh-3d/build'
import declaration from '@/registry/3d/depth-mesh-3d/node'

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
  const points = cloudPoints(cloudMaterial())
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

const executor = (ctx: ExecutionContext) => {
  const st = depthMeshStates.getOrCreate(ctx.nodeId, create)
  const s = settings(ctx)
  // The shape as the last frame left it.
  if (takePress(ctx.nodeId, 'export')) exportShape(st, s.mode === 'relief')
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
function exportShape(st: DepthMeshState, relief: boolean): void {
  const core = depthMeshCore.get()
  if (!core) return
  if (relief) {
    if (st.mesh) downloadBlob(new Blob([core.mod.toStl(st.mesh) as BlobPart], { type: 'model/stl' }), 'depth-relief.stl')
  } else if (st.cloud?.count && st.cloudUv) {
    const bytes = core.mod.cloudToPly(st.cloud, colorsFor(st) ?? undefined)
    downloadBlob(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), 'depth-cloud.ply')
  }
}

export default defineNode({ ...declaration, executor })
