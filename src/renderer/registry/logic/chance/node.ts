import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'chance',
  name: 'Chance',
  version: '1.0.0',
  category: 'logic',
  description: 'On each trigger, roll the dice: fires Yes with the given probability, otherwise No.',
  icon: 'dice-5',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
    { id: 'probability', type: 'number', label: 'Probability', description: 'Overrides the control: 0 never, 1 always' },
  ],
  outputs: [
    { id: 'yes', type: 'trigger', label: 'Yes' },
    { id: 'no', type: 'trigger', label: 'No' },
    { id: 'last', type: 'boolean', label: 'Last Roll', description: 'Whether the last roll came up Yes' },
  ],
  controls: [
    { id: 'probability', type: 'slider', label: 'Probability', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
  ],
  tags: ['chance', 'probability', 'random', 'dice', 'maybe', 'decide', 'prob', 'coin', 'gate'],
  info: {
    overview:
      'Each time Trigger fires, Chance rolls: with Probability 0.25, about one trigger in four comes out of Yes and the rest out of No. Use it to thin out a rhythm, add surprise to an installation, or split a stream of events two ways.',
    tips: [
      'Metronome beat into Chance at 0.3, Yes into a drum: a sparse, ever-changing hi-hat.',
      'Wire an LFO into Probability so the odds rise and fall over time.',
    ],
    pairsWith: ['metronome', 'random', 'repeat', 'counter'],
  },
}

export default defineNode({ definition })
