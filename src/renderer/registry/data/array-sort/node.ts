import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'array-sort',
  name: 'Array Sort',
  version: '1.0.0',
  category: 'data',
  description: 'Sort array values',
  icon: 'arrow-up-down',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'array', type: 'array', label: 'Array' }],
  outputs: [{ id: 'result', type: 'array', label: 'Result' }],
  controls: [
    {
      id: 'direction',
      type: 'select',
      label: 'Direction',
      default: 'ascending',
      props: { options: ['ascending', 'descending'] },
    },
    {
      id: 'type',
      type: 'select',
      label: 'Type',
      default: 'auto',
      props: { options: ['auto', 'numeric', 'alphabetic', 'natural'] },
    },
  ],
  tags: ['array', 'sort', 'order', 'ascending', 'descending'],
  info: {
    overview: 'Sorts the elements of an array in ascending or descending order. Supports auto-detection of type as well as explicit numeric or alphabetic sorting. Returns a new sorted array.',
    tips: [
      'Auto sorts numerically when every element is a number (or numeric string), otherwise alphabetically.',
      'Use "natural" to order labels like "item2" before "item10".',
      'Use "numeric" to force number ordering; non-numeric elements sort last.',
      'Chain with Array First/Last to quickly extract the minimum or maximum value.',
    ],
    pairsWith: ['array-first-last', 'array-reverse', 'array-unique', 'array-slice'],
  },
}

export default defineNode({ definition })
