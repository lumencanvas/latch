import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { THREE } from '@/services/visual/ThreeRenderer'
import { avatarOf } from '@/services/visual/avatars'
import type { Avatar } from '@hackbuild/avatar/three'
import { solvePose, type Landmark } from './solve'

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

const definition: NodeDefinition = {
  id: 'avatar-pose',
  name: 'Body → Avatar',
  version: '1.0.0',
  category: 'characters',
  description: 'A tracked body moves an avatar: torso, head, arms and legs from Pose',
  icon: 'person-standing',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'From an Avatar' },
    { id: 'worldLandmarks', type: 'data', label: 'World Landmarks', description: 'From Pose' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'The same avatar, posed: on to Alive, Face → Avatar or Scene 3D' },
    { id: 'detected', type: 'boolean', label: 'Tracking', description: 'A body is being followed' },
  ],
  controls: [
    { id: 'mirror', type: 'toggle', label: 'Mirror', default: true, description: 'Move like your reflection: turn off if it lifts the wrong arm' },
    { id: 'torso', type: 'toggle', label: 'Torso', default: true },
    { id: 'head', type: 'toggle', label: 'Head', default: true, description: 'Turn off when a Face → Avatar after it turns the head' },
    { id: 'arms', type: 'toggle', label: 'Arms', default: true },
    { id: 'legs', type: 'toggle', label: 'Legs', default: true, description: 'Legs out of view (sitting at a desk) stay as they are either way' },
    { id: 'lean', type: 'toggle', label: 'Lean', default: false, description: 'Lean toward and away from the camera as tracked. Off keeps the body upright: depth from a webcam reads an upright person as leaning far forward. With your hips out of view, Off also straightens a neck bent toward the desk' },
    { id: 'minVisibility', type: 'slider', label: 'Min visibility', default: 0.5, description: 'How sure Pose must be of a point before it moves a bone', props: { min: 0, max: 1, step: 0.05 } },
    { id: 'smoothing', type: 'slider', label: 'Smoothing', default: 0.5, description: 'Steadier but slower: 0 follows every jitter', props: { min: 0, max: 0.95, step: 0.05 } },
  ],
  tags: ['body tracking', 'pose', 'mocap', 'motion capture', 'vtuber', 'puppet', 'avatar', 'character', 'mediapipe', 'skeleton', 'mirror'],
  info: {
    overview:
      'Moves an avatar with your body from a webcam: wire a Webcam into Pose, its World Landmarks in here, and an Avatar into Avatar. Your torso, head, arms and legs drive its skeleton; Mirror makes it move like your reflection. What the camera can\'t see (your legs at a desk) stays as it is, and when you step away it eases back to rest.',
    tips: [
      'Put it right after the Avatar. Alive after it (Arms down off) adds breathing and blinking; Face → Avatar adds your expressions.',
      'With Face → Avatar too, turn Head off here and let the face turn the head: it reads the head more finely.',
      'Raise Min visibility if limbs flicker when you\'re half out of frame; raise Smoothing for steadier movement.',
    ],
    pairsWith: ['mediapipe-pose', 'avatar', 'avatar-face', 'avatar-presence', 'webcam'],
  },
}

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

export default defineNode({ definition, executor })
