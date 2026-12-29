import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/router/node'

// Co-located (was utility.ts routerExecutor): ctx.num maps NaN/±Infinity routes to the Route
// control instead of `out${NaN}` (which silenced all four outputs), and adds the control.
const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const ctl = Number(ctx.controls.get('route'))
  const route = Math.max(0, Math.min(3, Math.floor(ctx.num('route', Number.isFinite(ctl) ? ctl : 0))))
  return new Map<string, unknown>([[`out${route}`, ctx.inputs.get('value')]])
}

export default defineNode({ ...declaration, executor })
