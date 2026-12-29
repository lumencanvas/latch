import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/abs/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.num('value', 0)
  return new Map([['result', Math.abs(value)]])
}

export default defineNode({ ...declaration, executor })
