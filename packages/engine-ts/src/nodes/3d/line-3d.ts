import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { nodeMaterials, nodeObjects, primitiveGeoKeys, updatePrimitiveMesh } from '../../shared/3d/shared'
import { parsePoints } from '../../shared/3d/points'
import { curveOf } from '@/registry/3d/line-3d/curve'
import declaration, { DEFAULT_POINTS } from '@/registry/3d/line-3d/node'

/** Curve samples per segment for Smooth (and for a tube's length). */
const SAMPLES = 12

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

export default defineNode({ ...declaration, executor })
