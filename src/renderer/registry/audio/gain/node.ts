import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'gain',
  name: 'Gain',
  version: '1.0.0',
  category: 'audio',
  description: 'Adjust audio volume',
  icon: 'volume-1',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'gain', type: 'number', label: 'Gain (×)', description: 'Times the signal: 1 unchanged, 0.5 half, 0 silent' },
  ],
  outputs: [{ id: 'audio', type: 'audio', label: 'Audio' }],
  controls: [
    {
      id: 'gain', type: 'slider', label: 'Gain (×)', default: 1,
      description: 'Times the signal, not decibels (Volume on players and oscillators is in dB): 1 unchanged, 0.5 half, 2 double, 0 silent',
      props: { min: 0, max: 4, step: 0.01 },
    },
  ],
  tags: ['gain', 'volume', 'level', 'amplitude', 'amp', 'loudness'],
  info: {
    overview: 'Multiplies the audio signal amplitude by a gain factor. A value of 1 passes audio unchanged, values below 1 attenuate, and values above 1 amplify. This is the primary volume control node in any audio chain. Gain is a multiplier, so an envelope or LFO wired into it shapes the sound directly; the Volume controls on players and oscillators are in decibels instead.',
    tips: [
      'Connect an envelope output to the gain input for amplitude modulation.',
      'Place a gain node right before audio output as a master volume control.',
      'Use a gain of 0 as a quick mute, or connect an LFO for tremolo effects.',
    ],
    pairsWith: ['audio-output', 'oscillator', 'filter', 'envelope', 'audio-player'],
  },
}

export default defineNode({ definition })
