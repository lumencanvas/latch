import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/object-entries/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const outputs = new Map<string, unknown>()

  if (obj === null || obj === undefined || typeof obj !== 'object' || Array.isArray(obj)) {
    outputs.set('entries', [])
    outputs.set('count', 0)
    return outputs
  }

  const entries = Object.entries(obj)
  outputs.set('entries', entries)
  outputs.set('count', entries.length)
  return outputs
}

export default defineNode({ ...declaration, executor })
