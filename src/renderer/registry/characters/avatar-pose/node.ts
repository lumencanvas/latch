import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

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
    { id: 'minVisibility', type: 'slider', label: 'Min Visibility', default: 0.5, description: 'How sure Pose must be of a point before it moves a bone', props: { min: 0, max: 1, step: 0.05 } },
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

export default defineNode({ definition })
