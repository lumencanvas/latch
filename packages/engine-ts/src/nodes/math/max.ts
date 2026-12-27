import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/max/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = ctx.num('a', 0)
  const b = ctx.num('b', 0)
  return new Map([['result', Math.max(a, b)]])
}

export default defineNode({ ...declaration, executor })
