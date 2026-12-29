import { defineNode } from '@/engine/defineNode'
import { toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-starts-ends/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = toStr(ctx.inputs.get('input'))
  const search = toStr(ctx.inputs.get('search') ?? ctx.controls.get('search'))
  const caseSensitive = (ctx.controls.get('caseSensitive') as boolean) ?? true

  if (!input || !search) {
    return new Map([
      ['startsWith', 0],
      ['endsWith', 0],
    ])
  }

  let startsWith: boolean
  let endsWith: boolean

  if (caseSensitive) {
    startsWith = input.startsWith(search)
    endsWith = input.endsWith(search)
  } else {
    const lowerInput = input.toLowerCase()
    const lowerSearch = search.toLowerCase()
    startsWith = lowerInput.startsWith(lowerSearch)
    endsWith = lowerInput.endsWith(lowerSearch)
  }

  return new Map([
    ['startsWith', startsWith ? 1 : 0],
    ['endsWith', endsWith ? 1 : 0],
  ])
}

export default defineNode({ ...declaration, executor })
