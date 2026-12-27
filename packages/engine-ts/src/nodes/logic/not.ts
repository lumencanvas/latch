import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/logic/not/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.bool('value')
  return new Map([['result', !value ? 1 : 0]])
}

export default defineNode({ ...declaration, executor })
