import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/json-stringify/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = ctx.inputs.get('input')
  const pretty = (ctx.controls.get('pretty') as boolean) ?? false

  const outputs = new Map<string, unknown>()

  if (input === undefined) {
    outputs.set('output', '')
    return outputs
  }

  try {
    const result = pretty ? JSON.stringify(input, null, 2) : JSON.stringify(input)
    outputs.set('output', result)
  } catch {
    // Cyclic / BigInt values aren't serializable: surface it instead of failing silently.
    outputs.set('output', String(input))
    outputs.set('_error', 'Value is not JSON-serializable (circular reference or BigInt)')
  }

  return outputs
}

export default defineNode({ ...declaration, executor })
