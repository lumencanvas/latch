import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'histogram',
  name: 'Histogram',
  version: '1.0.0',
  category: 'math',
  description: 'Counts how often values fall in each range: the shape of a signal, and its most common value.',
  icon: 'chart-column',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'value', type: 'number', label: 'Value' },
    { id: 'trigger', type: 'trigger', label: 'Sample', description: 'With Sample on trigger, counts the value only when this fires' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'counts', type: 'array', label: 'Counts', description: 'How many values fell in each bin' },
    { id: 'mostCommon', type: 'number', label: 'Most Common', description: 'The value of the fullest bin (its whole number, or the middle of its range)' },
    { id: 'total', type: 'number', label: 'Total', description: 'Values counted' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Bins', default: 'even',
      description: 'Even: Count equal slices from Min to Max. Whole numbers: one bin per whole number from Min to Max.',
      props: { options: [{ value: 'even', label: 'Even slices' }, { value: 'whole', label: 'Whole numbers' }] },
    },
    { id: 'bins', type: 'number', label: 'Count', default: 10, when: { mode: 'even' }, props: { min: 1, max: 1024, step: 1 } },
    { id: 'min', type: 'number', label: 'Min', default: 0 },
    { id: 'max', type: 'number', label: 'Max', default: 1 },
    { id: 'window', type: 'number', label: 'Window', default: 0, description: 'Count only the last this-many values (0 = everything since start or Reset)', props: { min: 0, max: 100000, step: 1 } },
    {
      id: 'sample', type: 'select', label: 'Sample', default: 'every-frame',
      props: { options: [{ value: 'every-frame', label: 'Every frame' }, { value: 'on-trigger', label: 'On trigger' }] },
    },
  ],
  tags: ['histogram', 'histo', 'distribution', 'count', 'frequency', 'statistics', 'bins', 'mode', 'analyze chop', 'learn'],
  info: {
    overview:
      'Sorts each value into bins and counts them: Even slices splits Min–Max into Count equal ranges; Whole numbers gives one bin per whole number. Counts is the list of tallies, Most common the value of the fullest bin. Window keeps only recent values, so the shape follows what is happening now. Sample on trigger counts only when Sample fires, e.g. once per note.',
    tips: [
      'Feed notes in with Sample on trigger, then wire Counts into Random\'s Weights (Weighted kind): it plays new notes as often as yours occurred.',
      'Brightness from Analyze Image with a Window of 300 shows how a scene\'s light has been spread over the last few seconds.',
    ],
    pairsWith: ['random', 'analyze-image', 'monitor', 'audio-analyzer'],
  },
}

export default defineNode({ definition })
