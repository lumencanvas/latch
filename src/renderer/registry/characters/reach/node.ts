import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { THREE } from '@/services/visual/ThreeRenderer'
import { avatarOf } from '@/services/visual/avatars'
import { PoseLayer } from '@/services/visual/poseLayer'
import { ik } from '../ikLib'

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

const definition: NodeDefinition = {
  id: 'reach',
  name: 'Reach',
  version: '1.0.0',
  category: 'characters',
  description: 'An avatar\'s arm reaches for a point or an object',
  icon: 'hand',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'From an Avatar (or Alive)' },
    { id: 'target', type: 'object3d', label: 'Target', description: 'Reach for this object (instead of X/Y/Z)' },
    { id: 'x', type: 'number', label: 'X' },
    { id: 'y', type: 'number', label: 'Y' },
    { id: 'z', type: 'number', label: 'Z' },
    { id: 'weight', type: 'number', label: 'Weight', description: 'Overrides the control, 0–1' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'The same avatar: on to Scene 3D' },
    { id: 'reached', type: 'boolean', label: 'Reached', description: 'The hand gets there (false when it is out of reach)' },
  ],
  controls: [
    {
      id: 'arm', type: 'select', label: 'Arm', default: 'right',
      props: { options: [{ value: 'right', label: 'Right' }, { value: 'left', label: 'Left' }] },
    },
    { id: 'x', type: 'number', label: 'X', default: -0.25, description: 'Where to reach, in metres from its feet: sideways (its left is +X)', props: { step: 0.05 } },
    { id: 'y', type: 'number', label: 'Y', default: 1.3, description: 'Height', props: { step: 0.05 } },
    { id: 'z', type: 'number', label: 'Z', default: 0.4, description: 'In front of it', props: { step: 0.05 } },
    { id: 'weight', type: 'slider', label: 'Weight', default: 1, description: 'How far it goes from its pose to the reach', props: { min: 0, max: 1, step: 0.01 } },
  ],
  tags: ['reach', 'ik', 'inverse kinematics', 'arm', 'hand', 'grab', 'point', 'touch', 'avatar', 'character', 'wave'],
  info: {
    overview:
      'Makes an avatar reach out with one arm: for a point given in metres from its feet (X sideways, its left being +X; Y up; Z in front), or for an object wired into Target, which it follows. The elbow bends down and back as a person\'s does. Weight blends from the arm\'s pose to the reach, so an Envelope into Weight makes a reach ease in and out. Reached is false when the point is too far for the arm.',
    tips: [
      'A Mouse 3D or hand-tracking point into X/Y/Z makes the avatar reach where you point.',
      'Two Reach nodes, one per arm, for both hands.',
      'Put Reach last in the chain, after Alive and Look At: anything that turns the chest after it moves the hand off the point.',
    ],
    pairsWith: ['avatar', 'avatar-presence', 'look-at', 'envelope', 'scene-3d'],
  },
}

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

export default defineNode({ definition, executor })
