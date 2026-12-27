import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import declaration from '@/registry/subflows/subflow-output/node'

/**
 * Pass-through (subflow runtime): what's wired into this node leaves the instance's output port
 * (engine/expandGraph.ts rewires the outside wire to start here, from `value`).
 */
export function subflowOutputExecutor(ctx: ExecutionContext): Map<string, unknown> {
  const value = ctx.inputs.get('value')
  return value === undefined ? new Map() : new Map([['value', value]])
}

export default defineNode({ ...declaration, executor: subflowOutputExecutor })
