import { defineNode } from '@/engine/defineNode'
import { cachedRegExp, toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-replace/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = toStr(ctx.inputs.get('input'))

  // Use nullish coalescing to properly handle empty string inputs
  // If search input is connected (even as empty string), use it; otherwise fall back to control
  const searchInput = ctx.inputs.get('search')
  const replaceInput = ctx.inputs.get('replace')

  const search = searchInput !== undefined
    ? toStr(searchInput)
    : ((ctx.controls.get('search') as string) ?? '')
  const replace = replaceInput !== undefined
    ? toStr(replaceInput)
    : ((ctx.controls.get('replace') as string) ?? '')
  const useRegex = (ctx.controls.get('useRegex') as boolean) ?? false
  const replaceAll = (ctx.controls.get('replaceAll') as boolean) ?? true

  const outputs = new Map<string, unknown>()

  if (!input || !search) {
    outputs.set('result', input)
    return outputs
  }

  let result: string
  try {
    if (useRegex) {
      const flags = replaceAll ? 'g' : ''
      const regex = cachedRegExp(search, flags)
      result = input.replace(regex, replace) // $1 / $& references are intended here
    } else {
      if (replaceAll) {
        result = input.split(search).join(replace)
      } else {
        // Function replacer: a literal replacement must not interpret `$&` / `$1` patterns.
        result = input.replace(search, () => replace)
      }
    }
  } catch {
    // Invalid regex
    result = input
    outputs.set('_error', 'Invalid regex pattern')
  }

  outputs.set('result', result)
  return outputs
}

export default defineNode({ ...declaration, executor })
