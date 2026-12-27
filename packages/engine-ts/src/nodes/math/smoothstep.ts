import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/smoothstep/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.num('value', 0)
  const edge0 = ctx.num('edge0', 0)
  const edge1 = ctx.num('edge1', 1)

  // Clamp to 0-1 range. Guard the degenerate edge0 === edge1 (division by zero → NaN):
  // behave like a hard step at the shared edge.
  const denom = edge1 - edge0
  let t = denom !== 0 ? (value - edge0) / denom : (value < edge0 ? 0 : 1)
  t = Math.max(0, Math.min(1, t))

  // Hermite interpolation
  const result = t * t * (3 - 2 * t)

  return new Map([['result', result]])
}

export default defineNode({ ...declaration, executor })
