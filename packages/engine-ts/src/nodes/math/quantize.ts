import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/quantize/node'

/** Decimal places in `step` (0.25 → 2, 1e-7 → 7), capped at toFixed's useful range. */
function stepDecimals(step: number): number {
  const [mant, exp] = step.toExponential().split('e')
  const mantDecimals = (mant.split('.')[1] ?? '').length
  return Math.min(Math.max(mantDecimals - Number(exp), 0), 20)
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.num('value', 0)
  const step = Math.abs(ctx.num('step', 1))
  const mode = (ctx.controls.get('mode') as string) ?? 'round'

  if (step === 0) {
    return new Map([['result', value]])
  }

  const snap = mode === 'floor' ? Math.floor : mode === 'ceil' ? Math.ceil : Math.round
  // Round to the step's own decimal places to strip float dust (0.1-steps gave
  // 0.30000000000000004) without losing precision on large values (a significant-digit
  // round turned the timestamp 1732345678123 into 1732345678120).
  const result = Number((snap(value / step) * step).toFixed(stepDecimals(step)))

  return new Map([['result', result]])
}

export default defineNode({ ...declaration, executor })
