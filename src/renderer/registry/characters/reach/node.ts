import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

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

export default defineNode({ definition })
