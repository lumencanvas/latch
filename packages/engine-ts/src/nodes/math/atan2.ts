import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/atan2/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const y = ctx.num('y', 0)
  const x = ctx.num('x', 0)
  const deg = (ctx.controls.get('degrees') as boolean) ?? false
  return new Map([['result', Math.atan2(y, x) * (deg ? 180 / Math.PI : 1)]])
}

export default defineNode({ ...declaration, executor })
