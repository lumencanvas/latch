import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import declaration from '@/registry/subflows/subflow/node'

const executor = (ctx: ExecutionContext) => {
  const why = ctx.controls.get('_expandError')
  return new Map<string, unknown>([['_error', typeof why === 'string' && why ? why : 'This subflow could not run']])
}

export default defineNode({ ...declaration, executor })
