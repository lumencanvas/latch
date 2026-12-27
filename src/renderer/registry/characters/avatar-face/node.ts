import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'avatar-face',
  name: 'Face → Avatar',
  version: '1.0.0',
  category: 'characters',
  description: 'A tracked face drives an avatar: its expressions, blinks, mouth and head turn',
  icon: 'smile',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'From an Avatar (or Alive)' },
    { id: 'blendshapes', type: 'data', label: 'Blendshapes', description: 'From Face Mesh' },
    { id: 'headRotation', type: 'data', label: 'Head Rotation', description: 'From Face Mesh' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'The same avatar: on to Scene 3D' },
    { id: 'detected', type: 'boolean', label: 'Tracking', description: 'A face is being followed' },
  ],
  controls: [
    { id: 'face', type: 'toggle', label: 'Expressions', default: true, description: 'Smiles, brows, blinks, mouth and eyes' },
    { id: 'perfectSync', type: 'toggle', label: 'Perfect Sync', default: false, description: 'For avatars with all 52 ARKit shapes: drive them one by one instead of the VRM expressions' },
    { id: 'head', type: 'toggle', label: 'Head Turn', default: true },
    { id: 'turn', type: 'slider', label: 'Turn Amount', default: 1, description: 'How far the head follows yours', props: { min: 0, max: 1.5, step: 0.05 } },
    { id: 'mirror', type: 'toggle', label: 'Mirror', default: true, description: 'Move like your reflection: turn off if it turns and winks the other way' },
    { id: 'flipPitch', type: 'toggle', label: 'Flip Up/down', default: false, description: 'If it looks up when you look down' },
    { id: 'smoothing', type: 'slider', label: 'Smoothing', default: 0.5, description: 'Steadier but slower: 0 follows every jitter', props: { min: 0, max: 0.95, step: 0.05 } },
  ],
  tags: ['face tracking', 'vtuber', 'avatar', 'puppet', 'blendshapes', 'arkit', 'perfect sync', 'expressions', 'head tracking', 'mirror', 'character', 'mediapipe'],
  info: {
    overview:
      'Puppets an avatar with your face, VTuber style. Wire a Webcam into Face Mesh, its Blendshapes and Head Rotation into this, and an Avatar into Avatar. Your smile, frown, raised brows, blinks, winks and mouth shapes become the avatar\'s expressions, and your head turns its head. Mirror makes it move like your reflection. Perfect Sync drives avatars that carry all 52 ARKit face shapes one by one, for the finest detail. Smoothing steadies the tracking; when your face leaves the camera, it eases back to rest.',
    tips: [
      'While it follows your face it owns the avatar\'s face: Alive\'s mood and blink and the Avatar\'s Expression come back when you leave the camera.',
      'Lip Sync after it moves the mouth with your voice instead, which reads better than a camera at a distance.',
      'If the avatar turns or winks the opposite way, toggle Mirror; if it nods the wrong way, Flip up/down.',
    ],
    pairsWith: ['mediapipe-face', 'avatar', 'avatar-presence', 'lip-sync', 'webcam'],
  },
}

export default defineNode({ definition })
