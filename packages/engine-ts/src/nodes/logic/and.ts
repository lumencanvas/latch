import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/logic/and/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  // ctx.bool: the string "false" / "0" from an `any` source is false (Boolean("false") is true).
  const a = ctx.bool('a')
  const b = ctx.bool('b')
  return new Map([['result', a && b ? 1 : 0]])
}

export default defineNode({ ...declaration, executor })
