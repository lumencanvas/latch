import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-push/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')
  const value = ctx.inputs.get('value')
  const position = (ctx.controls.get('position') as string) ?? 'end'

  const arr = Array.isArray(array) ? [...array] : []

  if (value !== undefined) {
    if (position === 'start') {
      arr.unshift(value)
    } else {
      arr.push(value)
    }
  }

  return new Map<string, unknown>([['result', arr]])
}

export default defineNode({ ...declaration, executor })
