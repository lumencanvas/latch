import { defineNode } from '@/engine/defineNode'
import { toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-template/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = ctx.inputs.get('a')
  const b = ctx.inputs.get('b')
  const c = ctx.inputs.get('c')
  const d = ctx.inputs.get('d')
  const template = (ctx.controls.get('template') as string) ?? ''

  // Replace placeholders {a}, {b}, {c}, {d} with values
  // ONE pass with a function replacer: string replacements interpreted `$&`/`$1` patterns in
  // the VALUES (a value of "$&" re-inserted "{a}"), and objects printed "[object Object]".
  const values: Record<string, unknown> = { a, b, c, d }
  const result = template.replace(/\{([abcd])\}/g, (_, k: string) => toStr(values[k]))

  return new Map([['result', result]])
}

export default defineNode({ ...declaration, executor })
