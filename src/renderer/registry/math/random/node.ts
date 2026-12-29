import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'random',
  name: 'Random',
  version: '1.0.0',
  category: 'math',
  description: 'Random numbers: any value, a wandering walk, a shuffled deck, or weighted choices.',
  icon: 'shuffle',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'seed', type: 'number', label: 'Seed' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
    { id: 'weights', type: 'array', label: 'Weights', description: 'Weighted: how likely each index is, e.g. a Histogram\'s counts' },
  ],
  outputs: [
    { id: 'result', type: 'number', label: 'Result' },
    { id: 'index', type: 'number', label: 'Index', description: 'Which value was picked: its position from Min (Shuffle, Weighted, whole-number Uniform and Walk)' },
  ],
  controls: [
    {
      id: 'kind', type: 'select', label: 'Kind', default: 'uniform',
      description: 'Uniform: any value. Walk: wanders from the last value. Shuffle: every whole number from Min to Max once before any repeats. Weighted: picks indexes by weight.',
      props: { options: [
        { value: 'uniform', label: 'Uniform' }, { value: 'walk', label: 'Walk' },
        { value: 'shuffle', label: 'Shuffle' }, { value: 'weighted', label: 'Weighted' },
      ] },
    },
    { id: 'min', type: 'number', label: 'Min', default: 0 },
    { id: 'max', type: 'number', label: 'Max', default: 1 },
    { id: 'step', type: 'number', label: 'Step Size', default: 0.1, description: 'Walk: the most it moves per draw', when: { kind: 'walk' }, props: { min: 0, step: 0.01 } },
    { id: 'weights', type: 'text', label: 'Weights', default: '1, 1, 1', description: 'Weighted: one weight per index, e.g. "4, 2, 1" makes index 0 four times as likely as index 2. A wired Weights input replaces it.', when: { kind: 'weighted' } },
    { id: 'mode', type: 'select', label: 'Mode', default: 'every-frame', props: { options: ['every-frame', 'on-trigger'] } },
    { id: 'integer', type: 'toggle', label: 'Integers', default: false, description: 'Whole numbers (Shuffle and Weighted always are)' },
  ],
  tags: ['random', 'noise', 'rng', 'probabilistic', 'chance', 'generator', 'jitter', 'dice', 'drunk', 'urn', 'walk', 'shuffle', 'weighted', 'brownian'],
  info: {
    overview:
      'Draws random numbers, every frame or on each Trigger. Kind picks how: Uniform gives any value between Min and Max; Walk wanders up and down by at most Step size, bouncing off Min and Max; Shuffle deals every whole number from Min to Max once, in random order, before any repeats; Weighted picks index 0, 1, 2… with the odds in Weights and gives Min + index. A wired Seed makes Uniform a fixed value per seed and the other kinds a repeatable sequence.',
    tips: [
      'Walk with a small Step size on a filter cutoff or a colour drifts organically instead of jumping.',
      'Shuffle on a Metronome plays every clip or note once before repeating any, like a DJ\'s shuffle.',
      'Wire a Histogram\'s counts into Weights: Random then picks values as often as they turned up in the input.',
    ],
    pairsWith: ['metronome', 'histogram', 'chance', 'quantize'],
  },
}

export default defineNode({ definition })
