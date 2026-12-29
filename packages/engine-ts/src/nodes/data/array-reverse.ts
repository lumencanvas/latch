import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-reverse/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')

  if (!Array.isArray(array)) {
    return new Map<string, unknown>([['result', []]])
  }

  return new Map<string, unknown>([['result', [...array].reverse()]])
}

export default defineNode({ ...declaration, executor })
