import { defineNode } from '@/engine/defineNode'
import { toStr, unescapeSeparator } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-join/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')
  const separator = unescapeSeparator((ctx.controls.get('separator') as string) ?? ',')

  if (!Array.isArray(array)) {
    return new Map<string, unknown>([['result', '']])
  }

  // Objects/arrays as JSON (Array.join printed "[object Object]"); null/undefined stay empty.
  const parts = array.map((v) => (v === null || v === undefined ? '' : typeof v === 'object' ? toStr(v) : String(v)))
  return new Map<string, unknown>([['result', parts.join(separator)]])
}

export default defineNode({ ...declaration, executor })
