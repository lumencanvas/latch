import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'

/**
 * Copy Index (parity plan 8.1): inside a subflow a Replicator runs, which copy this is. The
 * expansion (`engine/expandGraph.ts`) writes `_copyIndex` and `_copyCount` into each copy's Copy
 * Index; anywhere else it is copy 0 of 1.
 */
const definition: NodeDefinition = {
  id: 'copy-index',
  name: 'Copy Index',
  version: '1.0.0',
  category: 'subflows',
  description: 'Inside a subflow a Replicator runs: which copy this is (0, 1, 2 …) and how far along (0 to 1).',
  icon: 'hash',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [
    { id: 'index', type: 'number', label: 'Index', description: '0 for the first copy, 1 for the next …' },
    { id: 'count', type: 'number', label: 'Count', description: 'How many copies there are' },
    { id: 'fraction', type: 'number', label: 'Fraction', description: '0 for the first copy to 1 for the last' },
  ],
  controls: [],
  tags: ['copy index', 'index', 'replicator', 'clone', 'instance', 'which', 'number', 'subflow', 'pd clone $1'],
  info: {
    overview:
      'Put it inside a subflow that a Replicator runs: it tells each copy which one it is. Index counts from 0, Count is how many copies there are, and Fraction goes from 0 for the first to 1 for the last, handy for spreading copies out or shading them from one colour to another. Outside a Replicator it is copy 0 of 1.',
    tips: [
      'Index × spacing → Pos X lines the copies up in a row.',
      'Fraction into a Color Ramp shades the copies across a gradient.',
      'Fraction × 360 → an angle arranges them in a circle.',
    ],
    pairsWith: ['replicator', 'math', 'color-ramp'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const index = Number(ctx.controls.get('_copyIndex') ?? 0) || 0
  const count = Math.max(1, Number(ctx.controls.get('_copyCount') ?? 1) || 1)
  return new Map<string, unknown>([['index', index], ['count', count], ['fraction', count > 1 ? index / (count - 1) : 0]])
}

export default defineNode({ definition, executor })
