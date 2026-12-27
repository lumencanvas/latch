import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/step/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.num('value', 0)
  const edge = ctx.num('edge', 0.5)

  const result = value < edge ? 0 : 1

  return new Map([['result', result]])
}

export default defineNode({ ...declaration, executor })
