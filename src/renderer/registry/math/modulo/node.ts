import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'modulo',
  name: 'Modulo',
  version: '1.0.0',
  category: 'math',
  description: 'Modulo (remainder) operation',
  icon: 'percent',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'value', type: 'number', label: 'Value' },
    { id: 'divisor', type: 'number', label: 'Divisor' },
  ],
  outputs: [
    { id: 'result', type: 'number', label: 'Result' },
    { id: 'quotient', type: 'number', label: 'Quotient' },
  ],
  controls: [
    { id: 'divisor', type: 'number', label: 'Divisor', default: 1 },
    {
      id: 'mode',
      type: 'select',
      label: 'Mode',
      default: 'Standard',
      props: {
        options: ['Standard', 'Positive', 'Floor'],
      },
    },
  ],
  info: {
    overview: 'Computes the remainder after dividing a value by a divisor. Supports Standard (JS %, sign of the value), Positive (Euclidean, always 0…|divisor|) and Floor (Python-style, sign of the divisor) modes. The Quotient output is the matching integer division. Useful for creating repeating patterns and cyclic behavior from increasing values.',
    tips: [
      'Use Positive mode to ensure the result is always non-negative.',
      'Combine with time to create looping counters or repeating animations.',
    ],
    pairsWith: ['divide', 'wrap', 'time', 'quantize'],
  },
}

export default defineNode({ definition })
