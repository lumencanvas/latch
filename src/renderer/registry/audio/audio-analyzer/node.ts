import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'audio-analyzer',
  name: 'Audio Analyzer',
  version: '1.0.0',
  category: 'audio',
  description: 'Analyze audio levels and frequencies',
  icon: 'bar-chart-2',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'audio', type: 'audio', label: 'Audio' }],
  outputs: [
    { id: 'level', type: 'number', label: 'Level' },
    { id: 'bass', type: 'number', label: 'Bass' },
    { id: 'mid', type: 'number', label: 'Mid' },
    { id: 'high', type: 'number', label: 'High' },
    { id: 'spectrum', type: 'data', label: 'Spectrum (32 bands, 0–1)' },
  ],
  controls: [
    {
      id: 'bands',
      type: 'select',
      label: 'Bands',
      // Wide, the split before 1.15, so data and presets saved without Bands keep it; new nodes start Musical (initialData).
      default: 'wide',
      description:
        'Where Bass, Mid and High split. Musical: Bass under 250 Hz (kick, bass line), Mid to 4 kHz (voices, chords), High to 16 kHz (hats, air). Wide: Bass is the bottom tenth of the spectrum (to about 2.4 kHz, so voices and most instruments land in it), Mid to half, High the rest. New Audio Analyzers start on Musical; Wide is how the bands split before 1.15, which flows and presets saved before then keep.',
      props: {
        options: [
          { value: 'music', label: 'Musical: bass to 250 Hz' },
          { value: 'wide', label: 'Wide: bass to 2.4 kHz' },
        ],
      },
    },
    { id: 'smoothing', type: 'number', label: 'Smoothing', default: 0.8, props: { min: 0, max: 0.99, step: 0.01 } },
    { id: 'attack', type: 'number', label: 'Attack (s)', default: 0, description: 'How fast Level rises (an envelope follower; 0 = instantly)', props: { min: 0, max: 5, step: 0.005 } },
    { id: 'release', type: 'number', label: 'Release (s)', default: 0, description: 'How slowly Level falls back (0 = instantly)', props: { min: 0, max: 10, step: 0.01 } },
  ],
  info: {
    overview: 'Splits an incoming audio signal into level, bass, mid, and high frequency bands as numeric outputs. Use it to drive visuals, animations, or any parameter that should react to sound.',
    tips: [
      'Increase smoothing (up to 0.99) for slower, more stable readings; decrease it for snappier response. At 1 the readings would never change, so 0.99 is the limit.',
      'Map the bass output to scale or brightness for kick-driven visual effects (with Bands on Musical, Bass is the kick and the bass line).',
      'Place this after a gain node to control the analysis input level independently of the output volume.',
      'Attack and Release turn Level into an envelope follower: a short attack with a long release gives a level that jumps on hits and decays smoothly.',
    ],
    pairsWith: ['audio-player', 'gain', 'oscillator', 'beat-detect'],
  },
}

/**
 * Version 2 (1.15): Bands. Bass used to be the bottom tenth of the spectrum, to about 2.4 kHz; new
 * nodes split it musically. A saved node keeps the split it was tuned with. Bands' default is the
 * old split too, since a preset keeps only what differs from the defaults: one saved before Bands
 * would otherwise recall the new split.
 */
export function migrate(data: Record<string, unknown>, from: number): Record<string, unknown> {
  if (from >= 2 || data.bands !== undefined) return data
  return { ...data, bands: 'wide' }
}

export default defineNode({
  definition,
  version: 2,
  migrate,
  initialData: () => ({ bands: 'music' }),
})
