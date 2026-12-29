import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'changed',
  name: 'Changed',
  version: '1.0.0',
  category: 'logic',
  description: 'Only output when value changes from previous',
  icon: 'diff',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'value', type: 'any', label: 'Value' }],
  outputs: [
    { id: 'result', type: 'any', label: 'Result' },
    { id: 'changed', type: 'boolean', label: 'Changed' },
  ],
  controls: [
    {
      id: 'threshold', type: 'number', label: 'By at Least', default: 0,
      description: 'Numbers only: count a change only once the value has moved this far from the last one passed on (ignores jitter). 0 = any change.',
      props: { min: 0, step: 0.01 },
    },
  ],
  tags: ['detect', 'change', 'state', 'difference', 'deadband', 'threshold', 'jitter', 'hysteresis', 'change chop'],
  info: {
    overview: 'Passes the input value through only when it differs from the previous value. Also outputs a boolean indicating whether the value changed. Useful for triggering downstream logic only when data actually updates.',
    tips: [
      'Use the Changed boolean output to trigger other nodes selectively.',
      'Place before expensive operations to avoid redundant processing.',
      'Set By at least to ignore sensor jitter: a noisy 0–1 reading with 0.05 only passes real moves.',
    ],
    pairsWith: ['gate', 'sample-hold', 'pass-if', 'trigger'],
  },
}

export default defineNode({ definition })
