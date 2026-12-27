import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/logic/switch/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const condition = ctx.bool('condition')
  const trueValue = ctx.inputs.get('true') ?? 1
  const falseValue = ctx.inputs.get('false') ?? 0
  return new Map([['result', condition ? trueValue : falseValue]])
}

export default defineNode({ ...declaration, executor })
