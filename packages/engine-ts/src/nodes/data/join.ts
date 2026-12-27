import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { itemArrived } from '../../shared/data/sequenceHelpers'
import declaration from '@/registry/data/join/node'

interface JoinState {
  items: unknown[]
  result: unknown[]
  last?: unknown
  seen?: boolean
}

/** Per node: the items collected so far and the last finished list. */
export const joinState = defineNodeState<JoinState>({ label: 'join' })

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

export default defineNode({ ...declaration, executor })
