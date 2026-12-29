import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { sameValue } from '../../shared/data/valueHelpers'
import declaration from '@/registry/data/debounce/node'

// Co-located (was utility.ts debounceExecutor). Fixes: (1) while the input was changing the
// node emitted NOTHING, so downstream fell back to its control defaults — it now holds the
// last settled value; (2) two JSON.stringify calls per frame threw on cyclic values and
// serialized textures — now a non-throwing structural compare (sameValue).
export const debounceState = defineNodeState<{
  pending: unknown
  lastChange: number
  settled: unknown
  hasPending: boolean
}>({ label: 'debounce' })

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const delay = Math.max(0, ctx.num('delay', 300))
  const now = ctx.totalTime * 1000

  let st = debounceState.get(ctx.nodeId)
  if (!st) {
    st = { pending: undefined, lastChange: now, settled: undefined, hasPending: false }
    debounceState.set(ctx.nodeId, st)
  }

  const reference = st.hasPending ? st.pending : st.settled
  if (!sameValue(value, reference)) {
    st.pending = value
    st.lastChange = now
    st.hasPending = true
  }
  if (st.hasPending && now - st.lastChange >= delay) {
    st.settled = st.pending
    st.hasPending = false
  }

  return new Map<string, unknown>([
    ['result', st.settled],
    ['pending', st.hasPending ? 1 : 0],
  ])
}

export default defineNode({ ...declaration, executor })
