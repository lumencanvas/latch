import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/to-boolean/node'

const STRICT_TRUE = new Set(['true', '1', 'yes', 'on'])

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const mode = (ctx.controls.get('mode') as string) ?? 'truthy'

  let result: boolean

  if (mode === 'strict') {
    // Explicit truthy tokens only (matches what users type into JSON / query strings).
    result = typeof value === 'string'
      ? STRICT_TRUE.has(value.trim().toLowerCase())
      : value === true || value === 1
  } else {
    // Truthy conversion
    result = Boolean(value)
  }

  return new Map<string, unknown>([['result', result ? 1 : 0]])
}

export default defineNode({ ...declaration, executor })
