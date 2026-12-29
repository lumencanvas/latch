import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'array-filter-nulls',
  name: 'Filter Nulls',
  version: '1.0.0',
  category: 'data',
  description: 'Remove null/undefined/empty values from array',
  icon: 'filter-x',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'array', type: 'array', label: 'Array' }],
  outputs: [
    { id: 'result', type: 'array', label: 'Result' },
    { id: 'removed', type: 'number', label: 'Removed' },
  ],
  controls: [
    { id: 'removeEmpty', type: 'toggle', label: 'Remove Empty Strings', default: true },
    { id: 'removeNaN', type: 'toggle', label: 'Remove NaN', default: false },
  ],
  tags: ['array', 'filter', 'null', 'clean', 'compact'],
  info: {
    overview: 'Removes null, undefined, and optionally empty string values from an array. Returns the cleaned array along with a count of how many elements were removed. Useful for sanitizing data before further processing.',
    tips: [
      'Enable the Remove Empty Strings toggle when working with user input or CSV data.',
      'Chain this before Array Length to get an accurate count of meaningful values.',
    ],
    pairsWith: ['array-length', 'array-unique', 'json-parse', 'to-array'],
  },
}

export default defineNode({ definition })
