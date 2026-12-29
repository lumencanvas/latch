import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'throttle',
  name: 'Throttle',
  version: '1.0.0',
  category: 'data',
  description: 'Limit how often value is output',
  icon: 'gauge',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'value', type: 'any', label: 'Value' },
    { id: 'interval', type: 'number', label: 'Interval (ms)' },
  ],
  outputs: [{ id: 'result', type: 'any', label: 'Result' }],
  controls: [
    { id: 'interval', type: 'number', label: 'Interval (ms)', default: 100, props: { min: 0, step: 10 } },
  ],
  tags: ['throttle', 'limit', 'rate', 'frequency'],
  info: {
    overview: 'Limits how often the output changes: a new input value passes immediately if the Interval has elapsed since the last update (leading edge); changes inside the window are held and the LATEST one is emitted when the window closes (trailing edge). A return to low (0 / false / nothing) passes immediately, so trigger pulses survive. Good for rate-limiting high-frequency data.',
    tips: [
      'Set the interval to match your target frame rate when throttling visual updates.',
      'Use Debounce instead if you only care about the final settled value after input stops.',
    ],
    pairsWith: ['debounce', 'counter', 'expression', 'monitor'],
  },
}

export default defineNode({ definition })
