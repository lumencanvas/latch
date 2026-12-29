import { defineNode } from '@/engine/defineNode'
import { FORBIDDEN_KEYS } from '../../shared/data/pathHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/object-create/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const result: Record<string, unknown> = {}
  for (const i of [1, 2, 3]) {
    const key = ctx.str(`key${i}`, '').trim()
    const value = ctx.inputs.get(`value${i}`)
    // Skip unset pairs and prototype-polluting keys (`result.__proto__ = v` would swap the
    // result's prototype rather than create a property).
    if (!key || value === undefined || FORBIDDEN_KEYS.has(key)) continue
    result[key] = value
  }

  return new Map<string, unknown>([['result', result]])
}

export default defineNode({ ...declaration, executor })
