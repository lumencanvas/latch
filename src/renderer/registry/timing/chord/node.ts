import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// Option values are EXACT bellows `CHORD_TYPES` keys — `chord(root, type)` builds an
// undefined interval set (and throws downstream) on an unknown key, so these match verbatim.
const CHORD_KINDS = [
  'maj', 'min', 'maj7', 'm7', '7', 'dim', 'aug', 'sus2', 'sus4',
  '6', 'm6', 'add9', 'm7b5', 'mMaj7', 'maj9', 'm9', '9',
]

const definition: NodeDefinition = {
  id: 'chord',
  name: 'Chord',
  version: '1.0.0',
  category: 'timing',
  description: 'Harmony source — emits a chord as a MIDI note array (bellowsjs theory)',
  icon: 'music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'root', type: 'number', label: 'Root' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
  ],
  outputs: [
    { id: 'notes', type: 'data', label: 'Notes' },
    { id: 'root', type: 'number', label: 'Root' },
    { id: 'bass', type: 'number', label: 'Bass' },
    { id: 'name', type: 'string', label: 'Symbol' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
  ],
  controls: [
    { id: 'rootPc', type: 'select', label: 'Root', default: 'C', props: { options: ROOTS } },
    { id: 'type', type: 'select', label: 'Type', default: 'maj', props: { options: CHORD_KINDS } },
    { id: 'octave', type: 'number', label: 'Octave', default: 4, props: { min: 1, max: 7, step: 1 } },
    { id: 'inversion', type: 'number', label: 'Inversion', default: 0, props: { min: -3, max: 3, step: 1 } },
  ],
  info: {
    overview:
      'A harmony source: pick a root and chord quality and it emits the chord as a MIDI note ARRAY (plus its root, bass note, and symbol like "Cmaj7"). Stateless — it recomputes every frame and passes any incoming trigger edge straight through, so it changes WHICH notes, never WHEN. Because Notes is an array, wire it into an Arpeggiator (or a poly voice) rather than straight into a mono instrument, which plays a single note per trigger. Feed a MIDI number into Root to transpose the chord live from a sequencer or LFO.',
    tips: [
      'Notes is an ARRAY — route it into an Arpeggiator to play the chord one note at a time.',
      'Inversion rotates the voicing up (+) or down (−) without changing the chord.',
      'Connect a MIDI number to Root to drive chord changes from a sequencer or random source.',
    ],
    pairsWith: ['arpeggiator', 'scale-quantize', 'step-sequencer', 'bellows-instrument', 'random'],
  },
  tags: ['chord', 'harmony', 'theory', 'notes', 'generative', 'midi', 'voicing'],
}

export default defineNode({ definition })
