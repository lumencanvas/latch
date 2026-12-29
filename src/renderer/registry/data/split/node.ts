import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'split',
  name: 'Split',
  version: '1.0.0',
  category: 'data',
  description: 'Hands out a list one item at a time: one per frame, or one per Next trigger.',
  icon: 'list-start',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'array', type: 'array', label: 'List' },
    { id: 'next', type: 'trigger', label: 'Next', description: 'When wired, each trigger gives the next item; unwired, it gives one per frame' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Back to the first item' },
  ],
  outputs: [
    { id: 'item', type: 'any', label: 'Item' },
    { id: 'index', type: 'number', label: 'Index', description: '0-based position of Item in the list' },
    { id: 'count', type: 'number', label: 'Count', description: 'How many items the list has' },
    { id: 'trigger', type: 'trigger', label: 'New Item', description: 'Fires with each item (wire it into Join or Batch\'s Add)' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires with the last item' },
  ],
  controls: [
    { id: 'loop', type: 'toggle', label: 'Loop', default: false, description: 'Start again from the first item after the last' },
  ],
  tags: ['split', 'iterate', 'each', 'for each', 'sequence', 'step', 'list', 'array', 'queue', 'unpack'],
  info: {
    overview:
      'Turns a list into a stream of items. Unwired, it hands out one item per frame until the end; wire a Metronome or a button into Next to step through on demand. A new list starts over from the first item. Index and Count say where it is, New item fires with each one and Done with the last. Loop goes round again.',
    tips: [
      'CSV rows into List and a Metronome into Next plays through a table, one row per beat.',
      'New item into Join\'s Add collects the processed items back into a list.',
      'Done into another node\'s trigger starts the next step when the list is finished.',
    ],
    pairsWith: ['csv', 'join', 'batch', 'metronome', 'object-get'],
  },
}

export default defineNode({ definition })
