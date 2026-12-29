import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { subflowDefault } from '@/utils/subflowDefault'
import declaration from '@/registry/subflows/subflow-input/node'

/**
 * Pass-through (subflow runtime): when the subflow runs inside an instance, the wire into the
 * instance's port arrives here as `value` (engine/expandGraph.ts). Unwired, it gives the instance's
 * own value for the port (Subflow node parameters), else the Default, or nothing, so the node it
 * feeds keeps its own setting.
 */
export function subflowInputExecutor(ctx: ExecutionContext): Map<string, unknown> {
  let wired = ctx.inputs.get('value')
  // A copy of a Replicator with Split lists on: its own item of a wired list (expandGraph.ts).
  const k = ctx.controls.get('_spreadIndex')
  // A port typed array wants the whole list (points, a palette): never split.
  if (typeof k === 'number' && Array.isArray(wired) && ctx.str('portType', 'any') !== 'array') wired = wired.length ? wired[k % wired.length] : undefined
  // Unwired: this instance's own value for the port (set on the Subflow node), else the Default.
  const own = ctx.controls.get('_instanceValue')
  const value = wired !== undefined ? wired : own !== undefined ? own : subflowDefault(ctx.controls.get('defaultValue'), ctx.str('portType', 'any'))
  return value === undefined ? new Map() : new Map([['value', value]])
}

export default defineNode({ ...declaration, executor: subflowInputExecutor })
