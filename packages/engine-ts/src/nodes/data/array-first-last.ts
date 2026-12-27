import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-first-last/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')
  const outputs = new Map<string, unknown>()

  if (!Array.isArray(array) || array.length === 0) {
    outputs.set('first', undefined)
    outputs.set('last', undefined)
    outputs.set('length', 0)
    return outputs
  }

  outputs.set('first', array[0])
  outputs.set('last', array[array.length - 1])
  outputs.set('length', array.length)
  return outputs
}

export default defineNode({ ...declaration, executor })
