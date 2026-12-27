import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/remap/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.num('value', 0)
  const inMin = (ctx.controls.get('inMin') as number) ?? 0
  const inMax = (ctx.controls.get('inMax') as number) ?? 1
  const outMin = (ctx.controls.get('outMin') as number) ?? 0
  const outMax = (ctx.controls.get('outMax') as number) ?? 100
  const clamp = (ctx.controls.get('clamp') as boolean) ?? true
  const easing = (ctx.controls.get('easing') as string) ?? 'linear'

  // Normalize to 0-1
  let t = inMax !== inMin ? (value - inMin) / (inMax - inMin) : 0

  // Clamp if enabled
  if (clamp) {
    t = Math.max(0, Math.min(1, t))
  }

  // Apply easing. The curves are only defined on [0,1]; with Clamp off, outside that range
  // extrapolate LINEARLY instead (ease-in squared negative t → positive output, folding the
  // curve back on itself — a non-monotonic mapping).
  if (t >= 0 && t <= 1) switch (easing) {
    case 'ease-in':
      t = t * t
      break
    case 'ease-out':
      t = 1 - (1 - t) * (1 - t)
      break
    case 'ease-in-out':
      t = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
      break
    // linear: no change
  }

  const result = t * (outMax - outMin) + outMin

  return new Map([['result', Number.isFinite(result) ? result : outMin]])
}

export default defineNode({ ...declaration, executor })
