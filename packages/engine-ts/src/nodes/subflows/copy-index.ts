import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import declaration from '@/registry/subflows/copy-index/node'

const executor = (ctx: ExecutionContext) => {
  const index = Number(ctx.controls.get('_copyIndex') ?? 0) || 0
  const count = Math.max(1, Number(ctx.controls.get('_copyCount') ?? 1) || 1)
  return new Map<string, unknown>([['index', index], ['count', count], ['fraction', count > 1 ? index / (count - 1) : 0]])
}

export default defineNode({ ...declaration, executor })
