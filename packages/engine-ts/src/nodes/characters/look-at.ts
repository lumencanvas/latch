import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { THREE } from '@/services/visual/ThreeRenderer'
import { avatarOf } from '@/services/visual/avatars'
import { PoseLayer } from '../../services/visual/poseLayer'
import { ik } from '../../shared/characters/ikLib'
import declaration from '@/registry/characters/look-at/node'

/**
 * Look At (parity plan 6.5): turns anything toward a point or another object. A plain object (a
 * model, a light, a spotlight cone) turns its front (+Z) to it; an avatar turns its head, shared
 * over chest, neck and head within a person's limits (`@hackbuild/ik`), and says when the point is
 * behind it. Added on top of the pose each frame without piling up (PoseLayer).
 */

interface LookState {
  obj: THREE.Object3D
  layer: PoseLayer
  prevYaw: number
}

export const lookStates = defineNodeState<LookState>({ label: 'look-at', dispose: (st) => st.layer.release() })

const v = new THREE.Vector3()
const q = new THREE.Quaternion()
/** Head-chain shares, chest to head. */
const WEIGHTS = { chest: 0.15, neck: 0.35, head: 0.5 }

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const out = new Map<string, unknown>([['object', obj ?? null], ['yaw', 0], ['pitch', 0], ['behind', false]])
  if (!(obj instanceof THREE.Object3D)) {
    lookStates.delete(ctx.nodeId) // unwired: turn back
    return out
  }

  const tgt = ctx.inputs.get('target')
  const target = new THREE.Vector3()
  if (tgt instanceof THREE.Object3D) {
    tgt.updateWorldMatrix(true, false)
    tgt.getWorldPosition(target)
  } else {
    target.set(ctx.num('x', 0), ctx.num('y', 1.5), ctx.num('z', 3))
  }
  const amount = Math.min(1, Math.max(0, ctx.num('amount', 1)))

  let st = lookStates.get(ctx.nodeId)
  if (!st || st.obj !== obj) {
    if (st) lookStates.delete(ctx.nodeId)
    st = { obj, layer: new PoseLayer(), prevYaw: 0 }
    lookStates.set(ctx.nodeId, st)
  }

  const avatar = avatarOf(obj)?.avatar
  const b = avatar?.bones as Partial<Record<string, THREE.Object3D>> | undefined
  if (avatar && b?.head) {
    const lib = ik()
    if (!lib) return out
    const parts = (['chest', 'neck', 'head'] as const).filter((n) => b[n])
    const chain = parts.map((n) => b[n] as THREE.Object3D)
    st.layer.begin(chain)
    avatar.root.updateWorldMatrix(true, true)
    const r = lib.lookAtChain(chain, parts.map((n) => WEIGHTS[n]), target, avatar.root.getWorldQuaternion(q), lib.limits, amount, st.prevYaw)
    st.layer.end(chain)
    st.prevYaw = r.yaw
    out.set('yaw', r.yaw * amount)
    out.set('pitch', r.pitch * amount)
    out.set('behind', r.behind)
    return out
  }

  // Any other object: its front (+Z) toward the point, by Amount.
  st.layer.begin([obj])
  const under = obj.quaternion.clone()
  obj.updateWorldMatrix(true, false)
  obj.lookAt(target)
  if (amount < 1) obj.quaternion.copy(under.slerp(obj.quaternion, amount))
  st.layer.end([obj])
  const dir = target.sub(obj.getWorldPosition(v))
  out.set('yaw', Math.atan2(dir.x, dir.z))
  out.set('pitch', Math.atan2(dir.y, Math.hypot(dir.x, dir.z)))
  return out
}

export default defineNode({ ...declaration, executor })
