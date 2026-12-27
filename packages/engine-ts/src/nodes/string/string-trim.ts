import { defineNode } from '@/engine/defineNode'
import { toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-trim/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = toStr(ctx.inputs.get('input'))
  const mode = (ctx.controls.get('mode') as string) ?? 'both'

  let result: string

  switch (mode) {
    case 'both':
      result = input.trim()
      break
    case 'start':
      result = input.trimStart()
      break
    case 'end':
      result = input.trimEnd()
      break
    default:
      result = input.trim()
  }

  return new Map([['result', result]])
}

export default defineNode({ ...declaration, executor })
