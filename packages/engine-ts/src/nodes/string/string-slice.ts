import { defineNode } from '@/engine/defineNode'
import { toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-slice/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = toStr(ctx.inputs.get('input'))
  const start = Math.trunc(ctx.num('start', 0))
  const end = Math.trunc(ctx.num('end', -1))

  const outputs = new Map<string, unknown>()

  if (!input) {
    outputs.set('result', '')
    outputs.set('length', 0)
    return outputs
  }

  // End -1 means "through the last element"; other negatives follow JS slice (-2 drops the
  // last two). Kept as-is so saved flows don't shift by one.
  const result = end === -1 ? input.slice(start) : input.slice(start, end)

  outputs.set('result', result)
  outputs.set('length', result.length)

  return outputs
}

export default defineNode({ ...declaration, executor })
