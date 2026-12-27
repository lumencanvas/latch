import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/to-number/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const defaultVal = (ctx.controls.get('default') as number) ?? 0
  const outputs = new Map<string, unknown>()

  if (value === null || value === undefined) {
    outputs.set('result', defaultVal)
    outputs.set('valid', 0)
    return outputs
  }

  // Number('') / Number('  ') is 0 — an empty field is not a valid number. Infinity isn't
  // usable downstream either.
  const blank = typeof value === 'string' && value.trim() === ''
  const num = blank ? NaN : Number(value)

  if (!Number.isFinite(num)) {
    outputs.set('result', defaultVal)
    outputs.set('valid', 0)
    return outputs
  }

  outputs.set('result', num)
  outputs.set('valid', 1)
  return outputs
}

export default defineNode({ ...declaration, executor })
