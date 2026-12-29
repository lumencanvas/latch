import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { THREE } from '@/services/visual/ThreeRenderer'
import { avatarOf } from '@/services/visual/avatars'
import { PoseLayer } from '../../services/visual/poseLayer'
import { ik } from '../../shared/characters/ikLib'
import declaration from '@/registry/characters/reach/node'

/**
 * Reach (parity plan 6.5): an avatar's arm reaches for a point or an object, the elbow bending down
 * and back the way an arm does (`@hackbuild/ik` two-bone solve). Weight blends from the arm's pose
 * to the reach, so a reach can ease in and out; the pose under it is kept (PoseLayer).
 */

interface ReachState {
  obj: THREE.Object3D
  side: string
  layer: PoseLayer
}

export const reachStates = defineNodeState<ReachState>({ label: 'reach', dispose: (st) => st.layer.release() })

const q = new THREE.Quaternion()

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const out = new Map<string, unknown>([['object', obj ?? null], ['reached', false]])
  if (!obj) {
    reachStates.delete(ctx.nodeId) // unwired: let the arm go
    return out
  }
  const avatar = avatarOf(obj)?.avatar
  if (!avatar) {
    reachStates.delete(ctx.nodeId)
    out.set('_error', 'Wire an Avatar into Avatar (a plain 3D model has no arms to move)')
    return out
  }
  const side = ctx.str('arm', 'right') === 'left' ? 'left' : 'right'
  const b = avatar.bones as Partial<Record<string, THREE.Object3D>>
  const upper = b[`${side}UpperArm`]
  const lower = b[`${side}LowerArm`]
  const hand = b[`${side}Hand`]
  if (!upper || !lower || !hand) {
    out.set('_error', `This avatar has no ${side} arm and hand bones`)
    return out
  }
  const lib = ik()
  if (!lib) return out

  let st = reachStates.get(ctx.nodeId)
  if (!st || st.obj !== obj || st.side !== side) {
    if (st) reachStates.delete(ctx.nodeId) // another arm: the old one goes back
    st = { obj: obj as THREE.Object3D, side, layer: new PoseLayer() }
    reachStates.set(ctx.nodeId, st)
  }

  const root = avatar.root
  root.updateWorldMatrix(true, true)
  const tgt = ctx.inputs.get('target')
  const target = new THREE.Vector3()
  if (tgt instanceof THREE.Object3D) {
    tgt.updateWorldMatrix(true, false)
    tgt.getWorldPosition(target)
  } else {
    root.localToWorld(target.set(ctx.num('x', -0.25), ctx.num('y', 1.3), ctx.num('z', 0.4)))
  }
  // The elbow bends down and back, in the avatar's own frame.
  const pole = new THREE.Vector3(0, -1, -0.5).normalize().applyQuaternion(root.getWorldQuaternion(q))
  const weight = Math.min(1, Math.max(0, ctx.num('weight', 1)))

  const arm = [upper, lower, hand]
  st.layer.begin(arm)
  const reached = weight > 0 ? lib.solveTwoBone(upper, lower, hand, target, pole, { weight }) : false
  st.layer.end(arm)
  out.set('reached', reached)
  return out
}

export default defineNode({ ...declaration, executor })
