import * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { isFloatBuffer } from '@/services/gpu/compute'
import { parsePoints } from '../points'

/**
 * Points 3D (G1 spike): many points in one draw call (THREE.Points), from a Positions buffer (GPU
 * Particles: x y z w per point) or a list of points. A buffer goes straight into the geometry's
 * attribute, no per-point objects, re-uploaded only when its version changes.
 */
interface PointsState {
  points: THREE.Points
  geometry: THREE.BufferGeometry
  material: THREE.PointsMaterial
  sprite: THREE.Texture
  /** The array the attribute wraps, and the buffer version last uploaded. */
  array: Float32Array | null
  version: number
  /** The source array last uploaded: a rebuilt kernel restarts its versions, so a version alone can repeat. */
  source: Float32Array | null
}

export const pointsStates = defineNodeState<PointsState>({
  label: 'points-3d',
  dispose: (st) => {
    st.points.parent?.remove(st.points)
    st.geometry.dispose()
    st.material.dispose()
    st.sprite.dispose()
  },
})

/** A soft round dot, so points aren't squares. */
function dotSprite(): THREE.Texture {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')
  const grad = g?.createRadialGradient?.(32, 32, 0, 32, 32, 32)
  if (g && grad) {
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.4, 'rgba(255,255,255,0.8)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, 64, 64)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function create(): PointsState {
  const geometry = new THREE.BufferGeometry()
  const sprite = dotSprite()
  const material = new THREE.PointsMaterial({ size: 0.03, sizeAttenuation: true, map: sprite, transparent: true, depthWrite: false })
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false // positions move on the GPU; the bounding sphere would be stale
  return { points, geometry, material, sprite, array: null, version: -1, source: null }
}

/** Point the geometry at `data` (x y z w per point), re-wrapping only when its size changes. */
function upload(st: PointsState, data: Float32Array, count: number, version: number): void {
  if (st.array === null || st.array.length !== data.length) {
    // A new size: a new geometry, and the old one disposed. Swapping the attribute alone would leave
    // its GL buffer behind (three frees buffers only through geometry.dispose()).
    const old = st.geometry
    st.geometry = new THREE.BufferGeometry()
    st.points.geometry = st.geometry
    old.dispose()
    st.array = new Float32Array(data.length)
    const inter = new THREE.InterleavedBuffer(st.array, 4)
    inter.setUsage(THREE.DynamicDrawUsage)
    st.geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(inter, 3, 0))
    st.version = -1
  }
  if (version === st.version && data === st.source) return
  st.source = data
  st.array.set(data)
  const attr = st.geometry.getAttribute('position') as THREE.InterleavedBufferAttribute
  attr.data.needsUpdate = true
  st.geometry.setDrawRange(0, count)
  st.version = version
}

const definition: NodeDefinition = {
  id: 'points-3d',
  name: 'Points 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Many points in one draw: from GPU Particles\' Positions or a list of points',
  icon: 'circle-dot',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'positions', type: 'buffer', label: 'Positions', description: 'x, y, z, w per point (GPU Particles)' },
    { id: 'points', type: 'data', label: 'Points', description: 'Or a list: [x, y, z] items, {x, y, z}, or numbers in threes' },
    { id: 'size', type: 'number', label: 'Size' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'count', type: 'number', label: 'Count' },
  ],
  controls: [
    { id: 'size', type: 'slider', label: 'Size', default: 0.03, props: { min: 0.001, max: 0.5, step: 0.001 } },
    { id: 'color', type: 'color', label: 'Colour', default: '#7dd3fc' },
    { id: 'opacity', type: 'slider', label: 'Opacity', default: 0.8, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'glow', type: 'toggle', label: 'Glow (add up)', default: true },
    { id: 'scaleWithDistance', type: 'toggle', label: 'Smaller far away', default: true },
  ],
  tags: ['points', 'point cloud', 'particles', 'gpu', 'buffer', 'stars', 'dots', '3d'],
  info: {
    overview:
      "Draws many points at once (one draw call): wire GPU Particles' Positions in for a GPU-moved swarm of up to a million, or a list of points (from Point Stream 3D, a data array) for a smaller cloud. Out comes an object for Scene 3D, so it's lit, moved and filmed like any other. Glow adds overlapping points together, bright where they bunch up.",
    tips: [
      'Keep Size small (0.01–0.05) for big counts; turn Glow off for solid dots.',
      'Put a Transform 3D after it to spin the whole cloud.',
    ],
    pairsWith: ['gpu-particles', 'scene-3d', 'transform-3d', 'point-stream-3d'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const st = pointsStates.getOrCreate(ctx.nodeId, create)
  const buf = ctx.inputs.get('positions')
  let count: number
  if (isFloatBuffer(buf) && buf.stride === 4) {
    count = buf.count
    upload(st, buf.data, count, buf.version)
  } else {
    const list = parsePoints(ctx.inputs.get('points') ?? [], 3)
    count = list.length
    if (count === 0) {
      // Nothing to draw (GPU Particles restarting, an empty list): draw none, keep the buffer.
      st.geometry.setDrawRange(0, 0)
      return outputs(st, ctx, 0)
    }
    const data = new Float32Array(Math.max(1, count) * 4)
    list.forEach(([x, y, z], i) => data.set([x, y, z, 1], i * 4))
    // A list has no version: compare it to what's there.
    const same = st.array !== null && st.array.length === data.length && st.array.every((v, i) => v === data[i])
    upload(st, data, count, same ? st.version : st.version + 1)
  }
  return outputs(st, ctx, count)
}

function outputs(st: PointsState, ctx: ExecutionContext, count: number): Map<string, unknown> {
  const wiredSize = ctx.inputs.get('size')
  const m = st.material
  m.size = typeof wiredSize === 'number' ? wiredSize : ctx.num('size', 0.03)
  m.color.set(ctx.str('color', '#7dd3fc'))
  m.opacity = ctx.num('opacity', 0.8)
  m.sizeAttenuation = ctx.bool('scaleWithDistance', true)
  const blending = ctx.bool('glow', true) ? THREE.AdditiveBlending : THREE.NormalBlending
  if (m.blending !== blending) { m.blending = blending; m.needsUpdate = true }
  return new Map<string, unknown>([['object', st.points], ['count', count]])
}

export default defineNode({ definition, executor })
