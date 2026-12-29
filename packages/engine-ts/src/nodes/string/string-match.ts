import { defineNode } from '@/engine/defineNode'
import { cachedRegExp, toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-match/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = toStr(ctx.inputs.get('input'))
  const pattern = (ctx.controls.get('pattern') as string) ?? '.*'
  const flags = (ctx.controls.get('flags') as string) ?? ''

  const outputs = new Map<string, unknown>()

  try {
    // Strip the `g` flag for the match: with `g`, String.match returns an array of full-match
    // strings and DROPS capture groups, so `groups`/`fullMatch` were garbage. This node reports a
    // single match + its groups, so global has no meaning here. (Other flags — i, m, s — kept.)
    const regex = cachedRegExp(pattern, flags.replace(/g/g, ''))
    const match = input.match(regex)

    if (match) {
      outputs.set('match', 1)
      outputs.set('groups', match.slice(1)) // Capture groups
      outputs.set('fullMatch', match[0])
    } else {
      outputs.set('match', 0)
      outputs.set('groups', [])
      outputs.set('fullMatch', '')
    }
  } catch {
    // Invalid regex
    outputs.set('match', 0)
    outputs.set('groups', [])
    outputs.set('fullMatch', '')
    outputs.set('_error', 'Invalid regex pattern')
  }

  return outputs
}

export default defineNode({ ...declaration, executor })
