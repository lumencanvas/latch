import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { itemArrived } from '../../shared/data/sequenceHelpers'
import declaration from '@/registry/data/batch/node'

interface BatchState {
  items: unknown[]
  batch: unknown[]
  /** Engine time the oldest pending item arrived, for the time limit. */
  since: number
  last?: unknown
  seen?: boolean
}

/** Per node: the pending items and the last batch sent. */
export const batchState = defineNodeState<BatchState>({ label: 'batch' })

const executor = (ctx: ExecutionContext) => {
  const s = batchState.getOrCreate(ctx.nodeId, () => ({ items: [], batch: [], since: 0 }))
  const now = ctx.totalTime
  if (itemArrived(ctx, s)) {
    if (!s.items.length) s.since = now
    s.items.push(ctx.inputs.get('item'))
  }
  const size = Math.max(0, Math.round(ctx.num('size', 10)))
  const interval = Math.max(0, ctx.num('interval', 0))
  const overlap = Math.max(0, Math.min(size > 0 ? size - 1 : Infinity, Math.round(ctx.num('overlap', 0))))
  const full = size > 0 && s.items.length >= size
  const due = interval > 0 && s.items.length > overlap && (now - s.since) * 1000 >= interval
  let sent = false
  if (full || due || (ctx.trig('flush') && s.items.length)) {
    s.batch = s.items.slice()
    s.items = overlap > 0 ? s.items.slice(-overlap) : []
    s.since = now
    sent = true
  }
  return new Map<string, unknown>([
    ['batch', s.batch],
    ['done', sent ? TRIGGER : 0],
    ['pending', s.items.length],
  ])
}

export default defineNode({ ...declaration, executor })
