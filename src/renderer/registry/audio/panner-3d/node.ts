import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'panner-3d',
  name: '3D Panner',
  version: '1.0.0',
  category: 'audio',
  description: 'Places a sound in 3D space around the listener, quieter with distance.',
  icon: 'orbit',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'x', type: 'number', label: 'X', description: 'Right of the listener (default listener: the origin, facing −Z)' },
    { id: 'y', type: 'number', label: 'Y', description: 'Above' },
    { id: 'z', type: 'number', label: 'Z', description: 'Behind (negative is in front)' },
  ],
  outputs: [{ id: 'audio', type: 'audio', label: 'Audio' }],
  controls: [
    { id: 'x', type: 'number', label: 'X', default: 0, props: { step: 0.1 } },
    { id: 'y', type: 'number', label: 'Y', default: 0, props: { step: 0.1 } },
    { id: 'z', type: 'number', label: 'Z', default: -1, props: { step: 0.1 } },
    {
      id: 'model', type: 'select', label: 'Panning', default: 'HRTF',
      description: 'HRTF: realistic on headphones, including above and behind. Equal power: a simple left/right pan, lighter on the CPU.',
      props: { options: [{ value: 'HRTF', label: 'HRTF (headphones)' }, { value: 'equalpower', label: 'Equal power' }] },
    },
    { id: 'rolloff', type: 'slider', label: 'Rolloff', default: 1, description: 'How fast it gets quieter with distance', props: { min: 0, max: 4, step: 0.05 } },
    { id: 'refDistance', type: 'number', label: 'Full Volume Within', default: 1, props: { min: 0.01, step: 0.1 } },
  ],
  tags: ['3d', 'spatial', 'panner', 'hrtf', 'binaural', 'surround', 'position', 'distance', 'spat', 'audio 3d'],
  info: {
    overview:
      'Puts a sound at a point in 3D space. It is heard from the listener: by default at the origin facing −Z, or from a 3D Camera with Audio listener turned on, so a sound attached to a moving 3D object pans and fades as the camera moves. HRTF panning is convincing on headphones, including above and behind; it gets quieter beyond "Full volume within", faster with more Rolloff.',
    tips: [
      'Wire the same X, Y and Z into a 3D object\'s transform so the sound comes from the object.',
      'Two LFOs (sine and cosine) into X and Z circle a sound around your head.',
      'Use headphones for HRTF; on speakers Equal power is clearer.',
    ],
    pairsWith: ['camera-3d', 'transform-3d', 'lfo', 'audio-output'],
  },
}

export default defineNode({ definition })
