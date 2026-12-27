import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-filter-nulls/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')
  const removeEmpty = (ctx.controls.get('removeEmpty') as boolean) ?? true
  const removeNaN = (ctx.controls.get('removeNaN') as boolean) ?? false
  const outputs = new Map<string, unknown>()

  if (!Array.isArray(array)) {
    outputs.set('result', [])
    outputs.set('removed', 0)
    return outputs
  }

  const originalLength = array.length
  const filtered = array.filter((item) => {
    if (item === null || item === undefined) return false
    if (removeEmpty && typeof item === 'string' && item === '') return false
    if (removeNaN && typeof item === 'number' && Number.isNaN(item)) return false
    return true
  })

  outputs.set('result', filtered)
  outputs.set('removed', originalLength - filtered.length)
  return outputs
}

export default defineNode({ ...declaration, executor })
