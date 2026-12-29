import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/object-values/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const outputs = new Map<string, unknown>()

  if (obj === null || obj === undefined || typeof obj !== 'object' || Array.isArray(obj)) {
    outputs.set('values', [])
    outputs.set('count', 0)
    return outputs
  }

  const values = Object.values(obj)
  outputs.set('values', values)
  outputs.set('count', values.length)
  return outputs
}

export default defineNode({ ...declaration, executor })
