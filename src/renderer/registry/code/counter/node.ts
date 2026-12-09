import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { counterExecutor } from '@/engine/executors/code'

// Co-located with its WINNING executor (dual-id resolution, Phase 6): the id lives in
// exactly one node.ts pairing the surviving definition with the matching executor, so the
// historical dedup crossing hazard is structurally gone. The rival implementation was deleted.
const definition: NodeDefinition = {
  id: 'counter',
  name: 'Counter',
  version: '1.0.0',
  category: 'code',
  description: 'Increment/decrement counter with min/max',
  icon: 'list-ordered',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'increment', type: 'trigger', label: 'Increment', multiple: true, description: 'Takes several wires: any of them steps it' },
    { id: 'decrement', type: 'trigger', label: 'Decrement', multiple: true, description: 'Takes several wires: any of them steps it' },
    { id: 'reset', type: 'trigger', label: 'Reset', multiple: true, description: 'Takes several wires: any of them resets it' },
    { id: 'set', type: 'number', label: 'Set Value' },
    { id: 'step', type: 'number', label: 'Step', description: 'Overrides the Step control: wire a changing value to add it on each Increment (an accumulator)' },
  ],
  outputs: [
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'normalized', type: 'number', label: 'Normalized' },
    { id: 'atMin', type: 'boolean', label: 'At Min' },
    { id: 'atMax', type: 'boolean', label: 'At Max' },
  ],
  controls: [
    { id: 'min', type: 'number', label: 'Min', default: 0 },
    { id: 'max', type: 'number', label: 'Max', default: 100 },
    { id: 'step', type: 'number', label: 'Step', default: 1 },
    { id: 'wrap', type: 'toggle', label: 'Wrap Around', default: false },
  ],
  tags: ['counter', 'count', 'increment', 'decrement', 'accum', 'accumulate', 'sum', 'total'],
  info: {
    overview: 'Maintains a count that responds to increment, decrement, and reset triggers (rising edges), stepping by Step within Min…Max. Set Value jumps the count whenever the wired value changes (clamped to the range), so increments keep working afterwards. The normalized output gives a 0-1 value based on the min/max range. Wrap mode makes the counter loop back to the opposite bound when it exceeds a limit.',
    tips: [
      'Connect a trigger node to increment for a manual step sequencer.',
      'Enable wrap mode and use normalized output to drive cyclic animations.',
      'Wire atMin and atMax to toggle or gate nodes to build conditional logic around boundaries.',
      'Wire a value into Step and a trigger into Increment to add up amounts (an accumulator); widen Min and Max to fit.',
      'Increment, Decrement and Reset take several wires: a key, a button and a beat can all step the same count.',
    ],
    pairsWith: ['trigger', 'gate', 'switch', 'interval'],
  },
}

export default defineNode({ definition, executor: counterExecutor })
