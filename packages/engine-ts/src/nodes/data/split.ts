import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { sameList } from '../../shared/data/sequenceHelpers'
import declaration from '@/registry/data/split/node'

interface SplitState {
  list: unknown[] | null
  /** The next index to hand out. */
  next: number
  item: unknown
  index: number
}

/** Per node: the list being stepped through and where it is. */
export const splitState = defineNodeState<SplitState>({ label: 'split' })

const executor = (ctx: ExecutionContext) => {
  const s = splitState.getOrCreate(ctx.nodeId, () => ({ list: null, next: 0, item: undefined, index: -1 }))
  const raw = ctx.inputs.get('array')
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw]
  if (!sameList(list, s.list)) {
    s.list = list
    s.next = 0 // a new list starts over
  }
  if (ctx.trig('reset')) s.next = 0
  const advance = ctx.inputs.has('next') ? ctx.trig('next') : true
  let fired = false
  let done = false
  if (advance && list.length) {
    if (s.next >= list.length && ctx.bool('loop', false)) s.next = 0
    if (s.next < list.length) {
      s.item = list[s.next]
      s.index = s.next++
      fired = true
      done = s.next >= list.length
    }
  }
  return new Map<string, unknown>([
    ['item', s.item],
    ['index', s.index],
    ['count', list.length],
    ['trigger', fired ? TRIGGER : 0],
    ['done', done ? TRIGGER : 0],
  ])
}

export default defineNode({ ...declaration, executor })
