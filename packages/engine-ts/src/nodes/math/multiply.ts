import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/multiply/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = ctx.num('a', 0)
  const b = ctx.num('b', 1)
  const r = a * b
  return new Map([['result', Number.isFinite(r) ? r : 0]])
}

export default defineNode({ ...declaration, executor })
