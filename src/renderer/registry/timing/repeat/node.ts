import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'repeat',
  name: 'Repeat',
  version: '1.0.0',
  category: 'timing',
  description: 'Turns one trigger into a burst: fires Count times, Spacing apart, with the index of each.',
  icon: 'repeat',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'trigger', type: 'trigger', label: 'Trigger', description: 'Starts a burst (restarts one in progress)' },
    { id: 'stop', type: 'trigger', label: 'Stop', description: 'Ends a burst early' },
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'spacing', type: 'number', label: 'Spacing' },
  ],
  outputs: [
    { id: 'trigger', type: 'trigger', label: 'Trigger', description: 'Fires Count times per burst' },
    { id: 'index', type: 'number', label: 'Index', description: '0, 1, 2… for each fire in the burst' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires once after the last' },
    { id: 'active', type: 'boolean', label: 'Active', description: 'A burst is running' },
  ],
  controls: [
    { id: 'count', type: 'number', label: 'Count', default: 4, props: { min: 1, max: 10000, step: 1 } },
    { id: 'spacing', type: 'number', label: 'Spacing', default: 100, description: 'Time between fires, in the unit below', props: { min: 0, step: 1 } },
    {
      id: 'unit', type: 'select', label: 'Unit', default: 'ms',
      description: 'Milliseconds, or frames. Fires are always at least 2 frames apart, so each one registers as its own trigger.',
      props: { options: [{ value: 'ms', label: 'Milliseconds' }, { value: 'frames', label: 'Frames' }] },
    },
  ],
  tags: ['repeat', 'burst', 'uzi', 'ratchet', 'roll', 'times', 'loop', 'stutter', 'flam'],
  info: {
    overview:
      'Each Trigger starts a burst: Repeat fires Count times, Spacing apart, sending 0, 1, 2… out of Index with each, then fires Done. A new Trigger mid-burst starts over; Stop ends it. Fires are at least two frames apart so each registers as its own trigger.',
    tips: [
      'A drum hit through Repeat (Count 3, Spacing 60 ms) makes a ratchet or a flam.',
      'Index into a Map Range or an array lookup steps through values during the burst.',
      'Done into another node chains an action after the burst.',
    ],
    pairsWith: ['metronome', 'chance', 'counter', 'envelope'],
  },
}

export default defineNode({ definition })
