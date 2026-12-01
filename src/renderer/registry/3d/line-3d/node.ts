import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { nodeMaterials, nodeObjects, primitiveGeoKeys, updatePrimitiveMesh } from '../shared'
import { parsePoints } from '../points'

/**
 * Line 3D (parity plan 5.6): a path through points. Thickness 0 draws a thin line (WebGL lines
 * are always one pixel wide); above 0 it becomes a tube mesh that takes a material and shadows.
 * Smooth runs a curve through the points instead of straight segments.
 */
const DEFAULT_POINTS = '-1, 0, 0; -0.5, 0.6, 0; 0, 0, 0; 0.5, 0.6, 0; 1, 0, 0'
/** Curve samples per segment for Smooth (and for a tube's length). */
const SAMPLES = 12

const definition: NodeDefinition = {
  id: 'line-3d',
  name: 'Line 3D',
  version: '1.0.0',
  category: '3d',
  description: 'A line through points in 3D: thin, or a tube with a thickness; straight or smooth, open or closed.',
  icon: 'spline',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'points', type: 'array', label: 'Points', description: 'x, y, z triples: [x, y, z, x, y, z…], [[x, y, z], …] or {x, y, z} items; overrides the Points control' },
    { id: 'thickness', type: 'number', label: 'Thickness', description: 'Overrides the Thickness control' },
    { id: 'material', type: 'material3d', label: 'Material', description: 'For a tube (Thickness above 0)' },
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
  ],
  controls: [
    { id: 'points', type: 'text', label: 'Points', default: DEFAULT_POINTS, description: 'x, y, z for each point, separated by ;' },
    { id: 'thickness', type: 'number', label: 'Thickness', default: 0, description: '0 = a thin line; more = a tube this wide', props: { min: 0, max: 10, step: 0.005 } },
    { id: 'smooth', type: 'toggle', label: 'Smooth', default: false, description: 'A curve through the points instead of straight segments' },
    { id: 'closed', type: 'toggle', label: 'Closed', default: false, description: 'Join the last point back to the first' },
    { id: 'color', type: 'color', label: 'Color', default: '#e0e0e0' },
  ],
  tags: ['line', 'path', 'polyline', 'spline', 'curve', 'tube', 'wire', 'trail', 'draw', '3d', 'geometry', 'catmull-rom'],
  info: {
    overview: 'Draws a path through a list of points in 3D. With Thickness 0 it is a thin line, cheap enough for thousands of points; give it a thickness and it becomes a tube you can light, colour with a material and cast shadows with. Smooth bends a curve through the points, and Closed joins the end back to the start for loops and rings.',
    tips: [
      'Wire a list of numbers that changes every frame (from a Code node or a sensor) to draw a live trace or a plot in 3D.',
      'Smooth with a few points makes graceful arcs; Closed + Smooth gives an organic loop.',
      'For a glowing neon line, give it a thickness and a Material 3D with emissive colour.',
    ],
    pairsWith: ['material-3d', 'scene-3d', 'transform-3d', 'point-stream-3d'],
  },
}

function curveOf(points: THREE.Vector3[], smooth: boolean, closed: boolean): THREE.Curve<THREE.Vector3> {
  if (smooth) return new THREE.CatmullRomCurve3(points, closed)
  const path = new THREE.CurvePath<THREE.Vector3>()
  const pts = closed ? [...points, points[0]] : points
  for (let i = 0; i < pts.length - 1; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]))
  return path
}

/** Drop whatever object this node had (a tube when it turns thin, a line when it turns thick). */
function dropObject(nodeId: string): void {
  const obj = nodeObjects.get(nodeId)
  if (!obj) return
  obj.parent?.remove(obj)
  if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) obj.geometry.dispose()
  nodeObjects.delete(nodeId)
  primitiveGeoKeys.delete(nodeId)
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = ctx.inputs.get('points')
  const raw = parsePoints(wired !== undefined ? wired : ctx.str('points', DEFAULT_POINTS), 3)
  const points = raw.map(([x, y, z]) => new THREE.Vector3(x, y, z))
  const thickness = Math.max(0, ctx.num('thickness', 0) || 0)
  const smooth = ctx.bool('smooth', false)
  const closed = ctx.bool('closed', false) && points.length > 2
  const key = `${JSON.stringify(raw)}|${smooth}|${closed}|${thickness}`
  const out = new Map<string, unknown>()
  if (points.length < 2) out.set('_error', 'Points needs at least two points (x, y, z; x, y, z)')
  const usable = points.length >= 2 ? points : [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0)]

  if (thickness > 0) {
    if (!(nodeObjects.get(ctx.nodeId) instanceof THREE.Mesh)) dropObject(ctx.nodeId)
    const curve = curveOf(usable, smooth, closed)
    const mesh = updatePrimitiveMesh(ctx, key, () => new THREE.TubeGeometry(curve, Math.max(2, (usable.length - 1) * SAMPLES), thickness / 2, 8, closed && smooth))
    out.set('object', mesh)
    return out
  }

  let line = nodeObjects.get(ctx.nodeId)
  if (!(line instanceof THREE.Line)) {
    dropObject(ctx.nodeId)
    let mat = nodeMaterials.get(ctx.nodeId)
    if (!(mat instanceof THREE.LineBasicMaterial)) {
      mat?.dispose()
      mat = new THREE.LineBasicMaterial()
      nodeMaterials.set(ctx.nodeId, mat)
    }
    line = closed ? new THREE.LineLoop(new THREE.BufferGeometry(), mat) : new THREE.Line(new THREE.BufferGeometry(), mat)
    nodeObjects.set(ctx.nodeId, line)
  }
  const l = line as THREE.Line
  // Closed swaps Line ↔ LineLoop (a different object).
  if ((l instanceof THREE.LineLoop) !== closed) {
    dropObject(ctx.nodeId)
    return executor(ctx)
  }
  if (primitiveGeoKeys.get(ctx.nodeId) !== key) {
    const drawn = smooth ? (curveOf(usable, true, closed) as THREE.CatmullRomCurve3).getPoints(Math.max(2, usable.length * SAMPLES)) : usable
    l.geometry.dispose()
    l.geometry = new THREE.BufferGeometry().setFromPoints(drawn)
    primitiveGeoKeys.set(ctx.nodeId, key)
  }
  const lineMaterial = l.material as THREE.LineBasicMaterial
  lineMaterial.color.set(ctx.str('color', '#e0e0e0'))
  l.position.set(ctx.num('posX', 0), ctx.num('posY', 0), ctx.num('posZ', 0))
  out.set('object', l)
  return out
}

export default defineNode({ definition, executor })
