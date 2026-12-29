import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/clamp/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = ctx.num('min', 0)
  const b = ctx.num('max', 1)
  // Normalise inverted bounds: Min > Max used to output a constant (Max) for every input.
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  // NaN input → the lower bound (the safety node must never emit NaN); ±Infinity still
  // clamps correctly against the finite bounds.
  const raw = ctx.inputs.get('value')
  const v = typeof raw === 'number' && !Number.isNaN(raw) ? raw : ctx.num('value', lo)
  return new Map([['result', Math.min(hi, Math.max(lo, v))]])
}

export default defineNode({ ...declaration, executor })
