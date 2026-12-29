import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/power/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const base = ctx.num('base', 0)
  const exponent = ctx.num('exponent', 2)
  const operation = (ctx.controls.get('operation') as string) ?? 'Power'

  let result: number
  switch (operation) {
    case 'Power':
      result = Math.pow(base, exponent)
      break
    case 'Sqrt':
      result = Math.sqrt(base)
      break
    case 'Cbrt':
      result = Math.cbrt(base)
      break
    case 'Log':
      result = Math.log(base) / Math.log(exponent) // Log base exponent
      break
    case 'Log10':
      result = Math.log10(base)
      break
    case 'Ln':
      result = Math.log(base)
      break
    case 'Exp':
      result = Math.exp(base)
      break
    default:
      result = Math.pow(base, exponent)
  }

  // Guard NaN *and* ±Infinity (e.g. log(0) = -Infinity, pow(0, -1) = Infinity) —
  // isNaN alone let infinities propagate downstream. (AUDIT §E.)
  return new Map([['result', Number.isFinite(result) ? result : 0]])
}

export default defineNode({ ...declaration, executor })
