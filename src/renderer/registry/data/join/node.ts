import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { itemArrived } from '../sequenceHelpers'

interface JoinState {
  items: unknown[]
  result: unknown[]
  last?: unknown
  seen?: boolean
}

/** Per node: the items collected so far and the last finished list. */
export const joinState = defineNodeState<JoinState>({ label: 'join' })

const definition: NodeDefinition = {
  id: 'join',
  name: 'Join',
  version: '1.0.0',
  category: 'data',
  description: 'Collects items into a list: a set number of them, or until Finish fires.',
  icon: 'list-end',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'item', type: 'any', label: 'Item' },
    { id: 'add', type: 'trigger', label: 'Add', description: 'When wired, each trigger adds the current Item (counts repeats); unwired, each change of Item is added' },
    { id: 'flush', type: 'trigger', label: 'Finish', description: 'Output what has been collected now' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Throw away what has been collected' },
  ],
  outputs: [
    { id: 'array', type: 'array', label: 'List', description: 'The last finished list (held until the next)' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a list is finished' },
    { id: 'collected', type: 'number', label: 'Collected', description: 'Items gathered towards the next list' },
  ],
  controls: [
    { id: 'count', type: 'number', label: 'Items per List', default: 0, description: '0 collects until Finish fires', props: { min: 0, step: 1 } },
  ],
  tags: ['join', 'collect', 'gather', 'accumulate', 'list', 'array', 'pack', 'sequence'],
  info: {
    overview:
      'The other half of Split: gathers items back into a list. It finishes a list after Items per list items, or whenever Finish fires (with Items per list at 0, only then), outputs it, and starts gathering the next. Wire a trigger into Add to say exactly when an item arrives, which also counts the same value twice; unwired, it adds the value each time it changes.',
    tips: [
      'Split\'s New item into Add and Done into Finish rebuilds a list after processing each item.',
      'Items per list 4 with a sensor in Item and a Metronome in Add samples four readings at a time.',
      'Reset throws away a half-gathered list.',
    ],
    pairsWith: ['split', 'batch', 'array-length', 'json-stringify'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const s = joinState.getOrCreate(ctx.nodeId, () => ({ items: [], result: [] }))
  if (ctx.trig('reset')) s.items = []
  if (itemArrived(ctx, s)) s.items.push(ctx.inputs.get('item'))
  const count = Math.max(0, Math.round(ctx.num('count', 0)))
  let done = false
  if ((count > 0 && s.items.length >= count) || (ctx.trig('flush') && s.items.length)) {
    s.result = s.items // at most one item arrives a frame, so it never runs past the count
    s.items = []
    done = true
  }
  return new Map<string, unknown>([
    ['array', s.result],
    ['done', done ? TRIGGER : 0],
    ['collected', s.items.length],
  ])
}

export default defineNode({ definition, executor })
