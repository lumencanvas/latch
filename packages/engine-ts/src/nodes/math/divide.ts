import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/divide/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = ctx.num('a', 0)
  const b = ctx.num('b', 1)
  // Finite-guard: a NaN operand (or ±Infinity) must not propagate a non-finite result.
  const r = b !== 0 ? a / b : 0
  return new Map([['result', Number.isFinite(r) ? r : 0]])
}

export default defineNode({ ...declaration, executor })
