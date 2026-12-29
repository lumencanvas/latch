import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'parse-float',
  name: 'Parse Float',
  version: '1.0.0',
  category: 'data',
  description: 'Parse string to floating point number',
  icon: 'percent',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'value', type: 'string', label: 'Value' }],
  outputs: [
    { id: 'result', type: 'number', label: 'Result' },
    { id: 'valid', type: 'boolean', label: 'Valid' },
  ],
  controls: [
    { id: 'default', type: 'number', label: 'Default', default: 0, props: { step: 0.01 } },
  ],
  tags: ['parse', 'float', 'decimal', 'convert'],
  info: {
    overview: 'Parses a string into a floating-point number. Returns the parsed value and a boolean indicating whether the conversion was valid. A configurable default is returned when parsing fails.',
    tips: [
      'Use the valid output to filter out non-numeric strings before performing math.',
      'It is lenient: leading numbers are read and trailing text ignored ("12.5px" → 12.5). Use To Number to reject such strings.',
    ],
    pairsWith: ['format-number', 'to-number', 'expression', 'compare'],
  },
}

export default defineNode({ definition })
