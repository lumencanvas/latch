import { defineNode } from '@/engine/defineNode'
import { unescapeSeparator } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/to-array/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const mode = (ctx.controls.get('mode') as string) ?? 'wrap'
  const separator = unescapeSeparator((ctx.controls.get('separator') as string) ?? ',')
  const trim = (ctx.controls.get('trim') as boolean) ?? false

  // Nothing to convert → empty array (wrap used to emit [undefined]).
  if (value === undefined || value === null) return new Map<string, unknown>([['result', []]])

  let result: unknown[]

  switch (mode) {
    case 'split':
      if (typeof value === 'string') {
        result = separator ? value.split(separator) : [value]
        if (trim) result = (result as string[]).map((s) => s.trim())
      } else {
        result = [value]
      }
      break
    case 'from':
      // Try to convert array-like to array
      if (Array.isArray(value)) {
        result = value
      } else if (typeof value === 'object' && Symbol.iterator in value) {
        // Sets, Maps (→ entries), typed arrays, generators…
        result = Array.from(value as Iterable<unknown>)
      } else if (typeof value === 'object' && 'length' in value) {
        result = Array.from(value as ArrayLike<unknown>)
      } else {
        result = [value]
      }
      break
    default: // wrap
      if (Array.isArray(value)) {
        result = value
      } else {
        result = [value]
      }
  }

  return new Map<string, unknown>([['result', result]])
}

export default defineNode({ ...declaration, executor })
