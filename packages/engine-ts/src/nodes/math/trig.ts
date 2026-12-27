import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/trig/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.num('value', 0)
  const fn = (ctx.controls.get('function') as string) ?? 'sin'
  const useDegrees = (ctx.controls.get('degrees') as boolean) ?? false

  // Convert to radians if needed
  const input = useDegrees ? (value * Math.PI) / 180 : value

  let result: number
  switch (fn) {
    case 'sin':
      result = Math.sin(input)
      break
    case 'cos':
      result = Math.cos(input)
      break
    case 'tan':
      result = Math.tan(input)
      break
    case 'asin':
      result = Math.asin(value) // asin/acos/atan take normalized values
      if (useDegrees) result = (result * 180) / Math.PI
      break
    case 'acos':
      result = Math.acos(value)
      if (useDegrees) result = (result * 180) / Math.PI
      break
    case 'atan':
      result = Math.atan(value)
      if (useDegrees) result = (result * 180) / Math.PI
      break
    case 'sinh':
      result = Math.sinh(input)
      break
    case 'cosh':
      result = Math.cosh(input)
      break
    case 'tanh':
      result = Math.tanh(input)
      break
    default:
      result = Math.sin(input)
  }

  // asin/acos outside [-1, 1] are NaN and tan at ±π/2 blows up; never emit non-finite.
  return new Map([['result', Number.isFinite(result) ? result : 0]])
}

export default defineNode({ ...declaration, executor })
