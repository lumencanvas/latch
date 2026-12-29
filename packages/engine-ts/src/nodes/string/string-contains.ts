import { defineNode } from '@/engine/defineNode'
import { toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-contains/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = toStr(ctx.inputs.get('input'))
  // Search can now be typed (input wins when wired).
  const search = toStr(ctx.inputs.get('search') ?? ctx.controls.get('search'))
  const caseSensitive = (ctx.controls.get('caseSensitive') as boolean) ?? true

  if (!input || !search) {
    return new Map([
      ['result', 0],
      ['index', -1],
    ])
  }

  let result: boolean
  let index: number

  if (caseSensitive) {
    index = input.indexOf(search)
    result = index !== -1
  } else {
    index = input.toLowerCase().indexOf(search.toLowerCase())
    result = index !== -1
  }

  return new Map([
    ['result', result ? 1 : 0],
    ['index', index],
  ])
}

export default defineNode({ ...declaration, executor })
