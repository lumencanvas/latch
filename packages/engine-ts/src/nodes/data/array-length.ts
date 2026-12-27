import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-length/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')
  const outputs = new Map<string, unknown>()

  if (!Array.isArray(array)) {
    outputs.set('length', 0)
    outputs.set('isEmpty', 1)
    return outputs
  }

  outputs.set('length', array.length)
  outputs.set('isEmpty', array.length === 0 ? 1 : 0)
  return outputs
}

export default defineNode({ ...declaration, executor })
