import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/object-merge/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = ctx.inputs.get('a')
  const b = ctx.inputs.get('b')

  const objA = (a && typeof a === 'object' && !Array.isArray(a)) ? a : {}
  const objB = (b && typeof b === 'object' && !Array.isArray(b)) ? b : {}

  const result = { ...objA, ...objB }
  return new Map<string, unknown>([['result', result]])
}

export default defineNode({ ...declaration, executor })
