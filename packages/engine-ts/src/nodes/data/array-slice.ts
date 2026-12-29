import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-slice/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')
  const start = Math.trunc(ctx.num('start', 0))
  const end = Math.trunc(ctx.num('end', -1))

  if (!Array.isArray(array)) {
    return new Map<string, unknown>([['result', []]])
  }

  // End -1 means "through the last element"; other negatives follow JS slice (-2 drops the
  // last two). Kept as-is so saved flows don't shift by one.
  const result = end === -1 ? array.slice(start) : array.slice(start, end)
  return new Map<string, unknown>([['result', result]])
}

export default defineNode({ ...declaration, executor })
