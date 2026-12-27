import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { THREE } from '@/services/visual/ThreeRenderer'
import { avatarOf } from '@/services/visual/avatars'
import type { Avatar } from '@hackbuild/avatar/three'
import { solvePose, type Landmark } from './avatar-pose/solve'
import declaration from '@/registry/characters/avatar-pose/node'

/**
 * Body → Avatar (parity plan 6.7): Pose's world landmarks move an avatar's body, VTuber and mocap
 * style. Solved by our own direction-matching solver on the normalized skeleton (the spike, against
 * kalidokit: docs/agents/plans/POSE_SOLVER_SPIKE_2026-12-02.md). It writes the pose like a clip, so it
 * goes right after the Avatar; Alive, Face → Avatar and the rest after it add to it. What the camera
 * can't see stays as it is; when the person leaves, the body eases back to rest.
 */

interface PoseState {
  avatar: Avatar
  /**
   * Its own smoothed pose per bone. The bones themselves still hold last frame's additions from the
   * nodes after it (Alive, Look At, Face → Avatar); smoothing from those would fold them in and
   * multiply them, so each frame starts from this instead.
   */
  pose: Map<THREE.Object3D, THREE.Quaternion>
}

function release(st: PoseState): void {
  for (const b of st.pose.keys()) b.quaternion.identity() // normalized bones rest at identity
  st.pose.clear()
}

export const poseStates = defineNodeState<PoseState>({ label: 'avatar-pose', dispose: release })

const REST = new THREE.Quaternion()

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const out = new Map<string, unknown>([['object', obj ?? null], ['detected', false]])
  if (!obj) {
    poseStates.delete(ctx.nodeId) // unwired: back to rest
    return out
  }
  const avatar = avatarOf(obj)?.avatar
  if (!avatar) {
    poseStates.delete(ctx.nodeId)
    out.set('_error', 'Wire an Avatar into Avatar (a plain 3D model has no skeleton to pose)')
    return out
  }

  let st = poseStates.get(ctx.nodeId)
  if (!st || st.avatar !== avatar) {
    if (st) poseStates.delete(ctx.nodeId)
    st = { avatar, pose: new Map() }
    poseStates.set(ctx.nodeId, st)
  }

  const dt = Math.min(0.1, Math.max(0, ctx.deltaTime))
  const smoothing = Math.min(0.99, Math.max(0, ctx.num('smoothing', 0.5)))
  const amount = 1 - Math.pow(smoothing, dt * 60)
  const raw = ctx.inputs.get('worldLandmarks')
  const lms = Array.isArray(raw) && raw.length >= 33 ? (raw as Landmark[]) : null

  // Start from its own pose, not from what the nodes after it added last frame.
  for (const [b, q] of st.pose) b.quaternion.copy(q)
  if (lms) {
    const moved = solvePose(avatar.bones as Partial<Record<string, THREE.Object3D>>, avatar.root, lms, ctx.bool('mirror', true), {
      torso: ctx.bool('torso', true),
      head: ctx.bool('head', true),
      arms: ctx.bool('arms', true),
      legs: ctx.bool('legs', true),
      lean: ctx.bool('lean', false),
      minVisibility: Math.min(1, Math.max(0, ctx.num('minVisibility', 0.5))),
      amount,
    })
    for (const b of moved) st.pose.set(b, b.quaternion.clone())
    out.set('detected', true)
  } else {
    // Nobody in view: ease what it moved back to rest, then let go.
    for (const [b, q] of st.pose) {
      q.slerp(REST, amount)
      b.quaternion.copy(q)
      if (q.angleTo(REST) < 1e-3) {
        b.quaternion.identity()
        st.pose.delete(b)
      }
    }
  }
  return out
}

export default defineNode({ ...declaration, executor })
