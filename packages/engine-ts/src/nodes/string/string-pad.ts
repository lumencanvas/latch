import { defineNode } from '@/engine/defineNode'
import { toStr } from '../../shared/string/strHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/string/string-pad/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const input = toStr(ctx.inputs.get('input'))
  // Clamp: a huge / NaN length threw "Invalid string length" (or allocated gigabytes) per frame.
  const length = Math.max(0, Math.min(10000, Math.floor(ctx.num('length', 10))))
  const char = (ctx.controls.get('char') as string) ?? ' '
  const mode = (ctx.controls.get('mode') as string) ?? 'start'

  const padChar = char || ' ' // Ensure at least space

  let result: string

  if (mode === 'start') {
    result = input.padStart(length, padChar)
  } else {
    result = input.padEnd(length, padChar)
  }

  return new Map([['result', result]])
}

export default defineNode({ ...declaration, executor })
