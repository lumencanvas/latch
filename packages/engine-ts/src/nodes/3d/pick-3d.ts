import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { TRIGGER } from '@/engine/trigger'
import { defineNodeState } from '@/engine/nodeState'
import declaration from '@/registry/3d/pick-3d/node'

/**
 * Pick 3D (parity plan 5.7): what is under a point of the camera's view. x and y are 0–1 from
 * the left and from the bottom, as the Pointer node gives them, so Pointer → Pick 3D is a hover or a
 * click on 3D objects. A ray from the camera through that point finds the nearest visible object.
 */
const pickState = defineNodeState<{ last: THREE.Object3D | null }>({ label: 'pick-3d' })
const raycaster = new THREE.Raycaster()
raycaster.params.Line = { threshold: 0.05 }
raycaster.params.Points = { threshold: 0.05 }

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const scene = ctx.inputs.get('scene')
  const camera = ctx.inputs.get('camera')
  const st = pickState.getOrCreate(ctx.nodeId, () => ({ last: null }))
  const out = new Map<string, unknown>([['hit', false], ['object', null], ['name', ''], ['point', []], ['normal', []], ['distance', 0], ['changed', 0]])
  if (!(scene instanceof THREE.Object3D) || !(camera instanceof THREE.Camera)) {
    if (st.last) { st.last = null; out.set('changed', TRIGGER) }
    return out
  }
  const x = ctx.num('x', 0.5)
  const y = ctx.num('y', 0.5)
  scene.updateMatrixWorld()
  camera.updateMatrixWorld()
  raycaster.setFromCamera(new THREE.Vector2(x * 2 - 1, y * 2 - 1), camera)
  // Nearest visible object (a hidden parent hides its children; lights and helpers aren't hit).
  // Not pickable: helpers (the grid, axes), particle batches (an invisible plane at the emitter),
  // or anything marked `userData.noPick`.
  const pickable = (o: THREE.Object3D | null): boolean => {
    for (let p = o; p; p = p.parent) if (!p.visible || p.userData?.noPick || p.type.endsWith('Helper')) return false
    return o!.type !== 'VFXBatch'
  }
  const hit = raycaster.intersectObjects(scene.children, true).find((h) => pickable(h.object))
  const object = hit?.object ?? null
  if (object !== st.last) { st.last = object; out.set('changed', TRIGGER) }
  if (!hit) return out
  const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null
  out.set('hit', true)
  out.set('object', hit.object)
  out.set('name', hit.object.name || hit.object.type)
  out.set('point', [hit.point.x, hit.point.y, hit.point.z])
  out.set('normal', normal ? [normal.x, normal.y, normal.z] : [])
  out.set('distance', hit.distance)
  return out
}

export default defineNode({ ...declaration, executor })
