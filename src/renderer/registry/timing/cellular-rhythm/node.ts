import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'cellular-rhythm',
  name: 'Cellular Rhythm',
  version: '1.0.0',
  category: 'timing',
  description: 'Rhythms that evolve by themselves: an elementary cellular automaton (Rule 30, 90, 110…) read as a step sequence (bellowsjs)',
  icon: 'grid',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'clock', type: 'trigger', label: 'Clock' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
    { id: 'rule', type: 'number', label: 'Rule' },
  ],
  outputs: [
    { id: 'trigger', type: 'trigger', label: 'Hit' },
    { id: 'gate', type: 'boolean', label: 'Cell On' },
    { id: 'step', type: 'number', label: 'Step' },
    { id: 'generation', type: 'number', label: 'Generation' },
    { id: 'row', type: 'array', label: 'Row (0/1)' },
  ],
  controls: [
    { id: 'rule', type: 'number', label: 'Rule (0–255)', default: 110, props: { min: 0, max: 255, step: 1 } },
    { id: 'width', type: 'number', label: 'Steps', default: 16, props: { min: 4, max: 64, step: 1 } },
    {
      id: 'start', type: 'select', label: 'Start From', default: 'single',
      props: { options: [{ value: 'single', label: 'One live cell' }, { value: 'random', label: 'Random (per Seed)' }] },
    },
    { id: 'seed', type: 'number', label: 'Seed', default: 0, props: { min: 0, max: 9999, step: 1 } },
  ],
  info: {
    overview:
      'A one-dimensional cellular automaton is a row of cells that are on or off; a Rule number (0–255) decides each cell’s next state from itself and its two neighbours. Read as a drum pattern, the row plays across one bar per clock steps, then evolves into the next generation, so the rhythm keeps changing in a structured way. Rule 110 and Rule 30 give complex, never-quite-repeating grooves; Rule 90 draws fractal Sierpinski patterns.',
    tips: [
      'Clock it at sixteenths from a Metronome and wire Hit into a Bellows Instrument on a drum preset or engine.',
      'Use two of these with different rules (or seeds) for kick and hat lines that interlock.',
      'Row outputs the whole current pattern, ready for a Step Sequencer or visuals.',
    ],
    pairsWith: ['metronome', 'bellows-instrument', 'step-sequencer', 'euclidean'],
  },
  tags: ['cellular automaton', 'rule 110', 'rule 30', 'generative', 'rhythm', 'drums', 'sequencer', 'bellows'],
}

export default defineNode({ definition })
