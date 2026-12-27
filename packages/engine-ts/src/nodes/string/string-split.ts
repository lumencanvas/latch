import { defineNode } from '@/engine/defineNode'
import { toStr, unescapeSeparator } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-split/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = toStr(ctx.inputs.get('input'))
  const separator = unescapeSeparator((ctx.controls.get('separator') as string) ?? ',')
  const limit = Math.max(0, Math.floor(ctx.num('limit', 0)))
  const trim = (ctx.controls.get('trim') as boolean) ?? false

  const outputs = new Map<string, unknown>()

  if (!input) {
    outputs.set('parts', [])
    outputs.set('first', '')
    outputs.set('count', 0)
    return outputs
  }

  // Handle empty separator - return whole string as single element instead of splitting into characters
  if (separator === '') {
    outputs.set('parts', [input])
    outputs.set('first', input)
    outputs.set('count', 1)
    return outputs
  }

  const raw = limit > 0 ? input.split(separator, limit) : input.split(separator)
  const parts = trim ? raw.map((p) => p.trim()) : raw

  outputs.set('parts', parts)
  outputs.set('first', parts[0] ?? '')
  outputs.set('count', parts.length)

  return outputs
}

export default defineNode({ ...declaration, executor })
