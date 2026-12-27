import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'array-range',
  name: 'Array Range',
  version: '1.0.0',
  category: 'data',
  description: 'Generate an array of sequential numbers',
  icon: 'list-tree',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'start', type: 'number', label: 'Start' },
    { id: 'end', type: 'number', label: 'End' },
    { id: 'step', type: 'number', label: 'Step' },
  ],
  outputs: [{ id: 'result', type: 'array', label: 'Result' }],
  controls: [
    { id: 'start', type: 'number', label: 'Start', default: 0 },
    { id: 'end', type: 'number', label: 'End (exclusive)', default: 10 },
    { id: 'step', type: 'number', label: 'Step', default: 1, props: { step: 0.1 } },
  ],
  tags: ['array', 'range', 'sequence', 'generate'],
  info: {
    overview: 'Generates an array of sequential numbers from Start up to (but not including) End, spaced by Step. Counts down automatically when End is below Start. Capped at 10,000 elements. Useful for creating index lists, iteration sequences, or evenly spaced numeric data.',
    tips: [
      'Use a fractional step value like 0.1 to generate fine-grained numeric sequences.',
      'Pair with Array Get and a Counter to step through a generated sequence one element at a time.',
    ],
    pairsWith: ['array-get', 'expression', 'counter', 'array-length'],
  },
}

export default defineNode({ definition })
