import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { constantExecutor } from '@/engine/executors/input'

const definition: NodeDefinition = {
  id: 'constant',
  name: 'Constant',
  version: '1.0.0',
  category: 'inputs',
  description: 'Output a constant value',
  icon: 'hash',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [{ id: 'value', type: 'number', label: 'Value' }],
  controls: [
    { id: 'value', type: 'number', label: 'Value', default: 0, exposable: true },
  ],
  // Control Panel tile: the value as a number box (generic rendering of its controls).
  performance: { size: { w: 3, h: 2 } },
  tags: ['constant', 'value', 'number', 'fixed', 'literal', 'source'],
  info: {
    overview: 'Outputs a single fixed numeric value that does not change over time. It is the simplest way to feed a known number into other nodes. The value control can be exposed for quick adjustment without opening the node.',
    tips: [
      'Use constants for thresholds or multipliers that you want to label clearly in the flow.',
      'Prefer a slider or knob instead when you need to tweak a value interactively during playback.',
    ],
    pairsWith: ['multiply', 'add', 'expression', 'map-range'],
  },
}

// `constant` outputs a fixed control value with no state — pure. Declaring it here keeps
// the derived COLOCATED_PURE_NODE_TYPES in parity with the authoritative PURE_NODE_TYPES.
export default defineNode({ definition, executor: constantExecutor, pure: true })
