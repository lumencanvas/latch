import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'audio-noise',
  name: 'Noise (audio)',
  version: '1.0.0',
  category: 'audio',
  description: 'White, pink or brown noise: a sound source for wind, surf, hi-hats and risers.',
  icon: 'audio-waveform',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'level', type: 'number', label: 'Level' },
    { id: 'gate', type: 'boolean', label: 'On', description: 'Overrides the On control' },
  ],
  outputs: [{ id: 'audio', type: 'audio', label: 'Audio' }],
  controls: [
    {
      id: 'color', type: 'select', label: 'Color', default: 'white',
      description: 'White is bright and hissy; pink is even across octaves; brown is deep, like surf.',
      props: { options: [{ value: 'white', label: 'White' }, { value: 'pink', label: 'Pink' }, { value: 'brown', label: 'Brown' }] },
    },
    { id: 'level', type: 'slider', label: 'Level', default: 0.3, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'gate', type: 'toggle', label: 'On', default: true },
  ],
  tags: ['noise', 'white noise', 'pink noise', 'brown noise', 'hiss', 'wind', 'noise~', 'pink~', 'noise chop'],
  info: {
    overview:
      'Plays continuous noise. White noise is bright, pink noise sounds even from low to high, and brown noise is deep and soft, like surf. Shape it with a Filter and an Envelope to make wind, waves, hi-hats or risers.',
    tips: [
      'Noise through a Filter with an LFO on the cutoff sounds like wind.',
      'A short Envelope on Level turns white noise into a hi-hat or snare.',
    ],
    pairsWith: ['filter', 'envelope', 'mixer', 'reverb'],
  },
}

export default defineNode({ definition })
