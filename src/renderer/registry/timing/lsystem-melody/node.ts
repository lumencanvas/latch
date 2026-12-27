import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const SCALE_NAMES = [
  'major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian',
  'harmonic minor', 'melodic minor', 'blues', 'major pentatonic', 'minor pentatonic', 'whole tone', 'chromatic',
]

const definition: NodeDefinition = {
  id: 'lsystem-melody',
  name: 'L-System Melody',
  version: '1.0.0',
  category: 'timing',
  description: 'Grows a melody from rewriting rules (a Lindenmayer system), the way plants grow: self-similar phrases in key (bellowsjs)',
  icon: 'git-branch',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'clock', type: 'trigger', label: 'Clock' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'note', type: 'number', label: 'Note' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
    { id: 'gate', type: 'boolean', label: 'Note On (off on rests)' },
    { id: 'symbol', type: 'string', label: 'Symbol' },
    { id: 'step', type: 'number', label: 'Step' },
    { id: 'length', type: 'number', label: 'Sequence Length' },
    { id: 'sequence', type: 'string', label: 'Grown String' },
  ],
  controls: [
    { id: 'axiom', type: 'text', label: 'Start (axiom)', default: 'A' },
    { id: 'rules', type: 'text', label: 'Rules', default: 'A=AB, B=CA, C=B-', description: 'Each letter is replaced by its right-hand side every generation. Separate rules with commas.' },
    { id: 'generations', type: 'number', label: 'Generations', default: 4, props: { min: 0, max: 8, step: 1 } },
    { id: 'mapping', type: 'text', label: 'Letter → Scale Degree', default: 'A=0, B=2, C=4, -=rest', description: 'Scale degree per letter (0 = root, 7 = an octave up); rest for silence. Letters with no mapping are skipped.' },
    { id: 'root', type: 'select', label: 'Root', default: 'C', props: { options: ROOTS } },
    { id: 'scaleName', type: 'select', label: 'Scale', default: 'minor pentatonic', props: { options: SCALE_NAMES } },
    { id: 'octave', type: 'number', label: 'Octave', default: 4, props: { min: 1, max: 7, step: 1 } },
  ],
  info: {
    overview:
      'An L-system starts from a short string (the axiom) and rewrites every letter with its rule each generation, growing a long, self-similar string, the same mathematics used to model plants and fractals. Here each letter maps to a scale degree, and the grown string plays one symbol per clock step, so you get melodies whose phrases echo and nest inside each other while staying in key.',
    tips: [
      'Small changes to a rule change the whole piece; more Generations make longer, more nested melodies.',
      'Map a letter to rest (e.g. -=rest) to put breathing space in the line; Gate drops on rests.',
      'The Grown String output shows the full sequence it is playing.',
    ],
    pairsWith: ['metronome', 'bellows-instrument', 'bellows-soundfont', 'melody-walk'],
  },
  tags: ['l-system', 'lindenmayer', 'fractal', 'generative', 'melody', 'sequencer', 'bellows'],
}

export default defineNode({ definition })
