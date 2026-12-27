import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/lerp/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = ctx.num('a', 0)
  const b = ctx.num('b', 1)
  const t = ctx.num('t', 0.5)

  const result = a + (b - a) * t

  return new Map([['result', Number.isFinite(result) ? result : 0]])
}

export default defineNode({ ...declaration, executor })
