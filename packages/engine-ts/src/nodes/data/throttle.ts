import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { sameValue } from '../../shared/data/valueHelpers'
import declaration from '@/registry/data/throttle/node'

// Co-located (was utility.ts throttleExecutor). The old version sampled on a fixed grid:
// a 1-frame trigger pulse was dropped unless it landed exactly on a sample frame, and
// `lastOutput = now` slipped the real rate up to a frame per period. Now change-driven
// with leading + trailing edges.
export const throttleState = defineNodeState<{
  lastEmit: number
  out: unknown
  lastIn: unknown
  pending: boolean
  pendingValue: unknown
}>({ label: 'throttle' })

const isLow = (v: unknown) => v === undefined || v === null || v === false || v === 0

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const interval = Math.max(0, ctx.num('interval', 100))
  const now = ctx.totalTime * 1000

  let st = throttleState.get(ctx.nodeId)
  if (!st) {
    st = { lastEmit: -Infinity, out: undefined, lastIn: undefined, pending: false, pendingValue: undefined }
    throttleState.set(ctx.nodeId, st)
  }

  const changed = !sameValue(value, st.lastIn)
  st.lastIn = value
  const windowOpen = now - st.lastEmit >= interval

  if (changed) {
    if (windowOpen) {
      st.out = value
      st.lastEmit = now
      st.pending = false
    } else if (isLow(value) && !isLow(st.out) && !st.pending) {
      // Falling edge of a pulse: let it through at once (doesn't consume the window).
      st.out = value
    } else {
      st.pending = true
      st.pendingValue = value
    }
  } else if (st.pending && windowOpen) {
    st.out = st.pendingValue
    st.lastEmit = now
    st.pending = false
  }

  return new Map<string, unknown>([['result', st.out]])
}

export default defineNode({ ...declaration, executor })
