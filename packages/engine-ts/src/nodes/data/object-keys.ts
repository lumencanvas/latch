import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/object-keys/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const outputs = new Map<string, unknown>()

  if (obj === null || obj === undefined || typeof obj !== 'object' || Array.isArray(obj)) {
    outputs.set('keys', [])
    outputs.set('count', 0)
    return outputs
  }

  const keys = Object.keys(obj)
  outputs.set('keys', keys)
  outputs.set('count', keys.length)
  return outputs
}

export default defineNode({ ...declaration, executor })
