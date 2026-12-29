import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/map-range/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.num('value', 0)
  const inMin = (ctx.controls.get('inMin') as number) ?? 0
  const inMax = (ctx.controls.get('inMax') as number) ?? 1
  const outMin = (ctx.controls.get('outMin') as number) ?? 0
  const outMax = (ctx.controls.get('outMax') as number) ?? 100

  // Normalize to 0-1 then scale to output range
  const normalized = inMax !== inMin ? (value - inMin) / (inMax - inMin) : 0
  const result = normalized * (outMax - outMin) + outMin

  return new Map([['result', Number.isFinite(result) ? result : outMin]])
}

export default defineNode({ ...declaration, executor })
