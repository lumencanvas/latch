import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// Option values are the EXACT bellows `SCALES` keys — `new Scale(root, name)` throws on an
// unknown name, so these must match verbatim (curated subset of the 34 bellows scales).
const SCALE_NAMES = [
  'major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian',
  'harmonic minor', 'melodic minor', 'blues',
  'major pentatonic', 'minor pentatonic', 'whole tone', 'chromatic',
]

const definition: NodeDefinition = {
  id: 'scale-quantize',
  name: 'Scale Quantize',
  version: '1.0.0',
  category: 'timing',
  description: 'Snap a MIDI note to the nearest tone of a musical scale (bellowsjs theory)',
  icon: 'music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'note', type: 'number', label: 'Note' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
  ],
  outputs: [
    { id: 'note', type: 'number', label: 'Note' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
    { id: 'degree', type: 'number', label: 'Degree' },
    { id: 'inScale', type: 'boolean', label: 'In Scale' },
  ],
  controls: [
    { id: 'root', type: 'select', label: 'Root', default: 'C', props: { options: ROOTS } },
    { id: 'scaleName', type: 'select', label: 'Scale', default: 'major', props: { options: SCALE_NAMES } },
    { id: 'transpose', type: 'number', label: 'Transpose', default: 0, props: { min: -24, max: 24, step: 1 } },
  ],
  info: {
    overview:
      'Forces incoming MIDI notes into a musical key. Pick a root and scale; every note fed in is snapped to the nearest scale tone (ties resolve down), transposed, and clamped to the 0–127 MIDI range. It only changes WHICH note plays, never WHEN — the trigger passes straight through, so wire a random/LFO/sequencer into Note and a clock into Trigger, then out to any synth or the Bellows Instrument.',
    tips: [
      'Feed a Random or LFO node into Note to get melodic, always-in-key results.',
      'The Trigger input is passed through unchanged — drive it from a metronome or step sequencer.',
      'Degree reports the scale-degree index of the output; In Scale is true when the raw input already fit the key.',
    ],
    pairsWith: ['random', 'lfo', 'metronome', 'step-sequencer', 'bellows-instrument', 'synth'],
  },
}

export default defineNode({ definition })
