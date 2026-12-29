import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'look-at',
  name: 'Look At',
  version: '1.0.0',
  category: 'characters',
  description: 'Turns an object, or an avatar\'s head, toward a point or another object',
  icon: 'scan-eye',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Object', description: 'What turns: any 3D object, or an avatar (its head turns)' },
    { id: 'target', type: 'object3d', label: 'Target', description: 'Look at this object (instead of X/Y/Z)' },
    { id: 'x', type: 'number', label: 'X' },
    { id: 'y', type: 'number', label: 'Y' },
    { id: 'z', type: 'number', label: 'Z' },
    { id: 'amount', type: 'number', label: 'Amount', description: 'Overrides the control, 0–1' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object', description: 'The same object, turned: on to Scene 3D' },
    { id: 'yaw', type: 'number', label: 'Yaw', description: 'Radians to the left (+) or right (−)' },
    { id: 'pitch', type: 'number', label: 'Pitch', description: 'Radians up (+) or down (−)' },
    { id: 'behind', type: 'boolean', label: 'Behind', description: 'The point is behind the avatar: past where a head can turn' },
  ],
  controls: [
    { id: 'x', type: 'number', label: 'X', default: 0, description: 'The point to look at, in the scene (metres)', props: { step: 0.1 } },
    { id: 'y', type: 'number', label: 'Y', default: 1.5, props: { step: 0.1 } },
    { id: 'z', type: 'number', label: 'Z', default: 3, props: { step: 0.1 } },
    { id: 'amount', type: 'slider', label: 'Amount', default: 1, description: 'How far it turns: 0 not at all, 1 all the way', props: { min: 0, max: 1, step: 0.01 } },
  ],
  tags: ['look at', 'aim', 'face', 'turn', 'track', 'follow', 'head', 'gaze', 'avatar', 'character', 'orient', 'point at'],
  info: {
    overview:
      'Turns something toward a point or another object, every frame. A 3D model, a light or a camera turns its front toward it; an avatar turns its head, shared between chest, neck and head and never further than a person can turn, and Behind says when the point has gone behind it. Give the point with X/Y/Z in scene metres, or wire an object into Target to follow it.',
    tips: [
      'Wire a moving object (a Particles emitter, a ball from Physics) into Target to follow it.',
      'Use Alive\'s own Look for an avatar that looks around by itself; Look At is for one that tracks something exactly.',
      'Amount from an Envelope eases a turn in and out.',
    ],
    pairsWith: ['avatar', 'avatar-presence', 'transform-3d', 'scene-3d', 'spot-light-3d'],
  },
}

export default defineNode({ definition })
