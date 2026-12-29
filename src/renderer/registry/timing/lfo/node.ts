import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'lfo',
  name: 'LFO',
  version: '1.0.0',
  category: 'timing',
  description: 'Low frequency oscillator',
  icon: 'waves',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'frequency', type: 'number', label: 'Frequency' },
    { id: 'amplitude', type: 'number', label: 'Amplitude' },
    { id: 'offset', type: 'number', label: 'Offset' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'value', type: 'number', label: 'Value' },
    { id: 'phase', type: 'number', label: 'Phase', description: '0–1 through the cycle (Phase offset included): drive other things in step' },
  ],
  controls: [
    { id: 'frequency', type: 'number', label: 'Frequency (Hz)', default: 1, props: { step: 0.01 } },
    { id: 'amplitude', type: 'number', label: 'Amplitude', default: 1, props: { step: 0.01 } },
    { id: 'offset', type: 'number', label: 'Offset', default: 0, props: { step: 0.01 } },
    { id: 'phase', type: 'slider', label: 'Phase', default: 0, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'waveform', type: 'select', label: 'Waveform', default: 'sine', props: { options: ['sine', 'square', 'triangle', 'sawtooth'] } },
  ],
  performance: { size: { w: 4, h: 3 }, accent: '#f59e0b', sets: ['frequency', 'amplitude'], output: true },
  tags: ['lfo', 'oscillator', 'modulation', 'wobble', 'wave', 'sine', 'automation', 'cycle', 'low frequency'],
  info: {
    overview: 'Generates a continuous oscillating value (offset ± amplitude) at a given frequency in Hz. Supports sine, square, triangle, and sawtooth waveforms. Frequency, amplitude and offset can be wired for modulation; the phase accumulates smoothly, so changing the frequency never makes the output jump. Reset restarts the cycle (plus the Phase offset). Commonly used to animate parameters like color, position, or shader uniforms over time.',
    tips: [
      'Use the offset control to shift the output range so it stays positive when feeding into parameters that do not accept negative values.',
      'Square waveform at low frequency works well as an on/off toggle signal.',
      'Connect the output to a map-range node to rescale the LFO to any arbitrary range.',
    ],
    pairsWith: ['map-range', 'shader', 'smooth', 'blend', 'color-correction'],
  },
}

export default defineNode({ definition })
