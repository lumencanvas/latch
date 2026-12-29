import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/wrap/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.num('value', 0)
  const min = ctx.num('min', 0)
  const max = ctx.num('max', 1)

  const range = max - min

  if (range === 0) {
    return new Map([['result', min]])
  }

  // Proper wrap that handles negatives correctly
  const result = ((value - min) % range + range) % range + min

  // Finite-guard: a non-finite input value must not emit NaN (same pattern as power).
  return new Map([['result', Number.isFinite(result) ? result : min]])
}

export default defineNode({ ...declaration, executor })
