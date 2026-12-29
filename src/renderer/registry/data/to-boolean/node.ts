import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'to-boolean',
  name: 'To Boolean',
  version: '1.0.0',
  category: 'data',
  description: 'Convert value to boolean (truthy/falsy)',
  icon: 'toggle-right',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'value', type: 'any', label: 'Value' }],
  outputs: [{ id: 'result', type: 'boolean', label: 'Result' }],
  controls: [
    {
      id: 'mode',
      type: 'select',
      label: 'Mode',
      default: 'truthy',
      props: { options: ['truthy', 'strict'] },
    },
  ],
  tags: ['convert', 'boolean', 'truthy', 'cast'],
  info: {
    overview: 'Converts any value to a boolean. In truthy mode, standard JavaScript truthiness rules apply. In strict mode, only true, 1 and the strings "true", "1", "yes" and "on" (any case, trimmed) produce true; everything else is false. Useful for normalizing toggle states from various data sources.',
    tips: [
      'Use strict mode when parsing string-based boolean values from JSON or query parameters.',
      'Connect the output to a Gate node to open or close data flow based on the converted value.',
    ],
    pairsWith: ['gate', 'compare', 'to-number', 'select'],
  },
}

export default defineNode({ definition })
