import { defineNode } from '@/engine/defineNode'
import { toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-concat/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = toStr(ctx.inputs.get('a'))
  const b = toStr(ctx.inputs.get('b'))
  const c = toStr(ctx.inputs.get('c'))
  const d = toStr(ctx.inputs.get('d'))
  const separator = (ctx.controls.get('separator') as string) ?? ''

  // Filter out empty strings before joining
  const parts = [a, b, c, d].filter((s) => s !== '')
  const result = parts.join(separator)

  return new Map([['result', result]])
}

export default defineNode({ ...declaration, executor })
