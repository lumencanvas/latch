import { defineNode } from '@/engine/defineNode'
import { toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-length/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = toStr(ctx.inputs.get('input'))

  return new Map([
    // Count characters (code points), so an emoji is 1, not 2 UTF-16 units.
    ['length', Array.from(input).length],
    ['isEmpty', input.length === 0 ? 1 : 0],
  ])
}

export default defineNode({ ...declaration, executor })
