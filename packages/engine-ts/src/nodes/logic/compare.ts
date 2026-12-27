import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/logic/compare/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = ctx.num('a', 0)
  const b = ctx.num('b', 0)
  const operator = (ctx.controls.get('operator') as string) ?? '=='

  let result: boolean
  switch (operator) {
    case '==':
      result = a === b
      break
    case '!=':
      result = a !== b
      break
    case '>':
      result = a > b
      break
    case '>=':
      result = a >= b
      break
    case '<':
      result = a < b
      break
    case '<=':
      result = a <= b
      break
    default:
      result = false
  }

  return new Map([['result', result ? 1 : 0]])
}

export default defineNode({ ...declaration, executor })
