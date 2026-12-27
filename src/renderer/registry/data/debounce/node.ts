import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'debounce',
  name: 'Debounce',
  version: '1.0.0',
  category: 'data',
  description: 'Only output value after it stops changing for a period',
  icon: 'timer',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'value', type: 'any', label: 'Value' },
    { id: 'delay', type: 'number', label: 'Delay (ms)' },
  ],
  outputs: [
    { id: 'result', type: 'any', label: 'Result' },
    { id: 'pending', type: 'boolean', label: 'Pending' },
  ],
  controls: [
    { id: 'delay', type: 'number', label: 'Delay (ms)', default: 300, props: { min: 0, step: 10 } },
  ],
  tags: ['debounce', 'delay', 'wait', 'settle'],
  info: {
    overview: 'Waits until the input stops changing for the Delay, then outputs it. While the input is still changing the output HOLDS the last settled value (it never goes blank), and Pending is 1. Ideal for handling rapid user input or noisy sensor data.',
    tips: [
      'Set the delay to 300ms or more for text input to avoid excessive downstream updates.',
      'Use Throttle instead if you need regular updates at a fixed interval rather than waiting for silence.',
    ],
    pairsWith: ['throttle', 'http-request', 'expression', 'gate'],
  },
}

export default defineNode({ definition })
