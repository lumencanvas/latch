import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/parse-int/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const raw = ctx.str('value', '').trim()
  // Radix outside 2-36 made parseInt return NaN for EVERY input with no feedback.
  const radix = Math.max(2, Math.min(36, Math.floor(ctx.num('radix', 10))))
  // Strip the conventional base prefixes (keeping a sign): '#ff0000' / '0x1f' for 16,
  // '0b1010' for 2, '0o17' for 8 — parseInt only understands '0x' itself, and '0b1010'
  // silently parsed as 0.
  const prefix = radix === 16 ? /^([+-]?)(?:#|0x)/i : radix === 2 ? /^([+-]?)0b/i : radix === 8 ? /^([+-]?)0o/i : null
  const value = prefix ? raw.replace(prefix, '$1') : raw
  const defaultVal = (ctx.controls.get('default') as number) ?? 0
  const outputs = new Map<string, unknown>()

  const parsed = parseInt(value, radix)

  if (isNaN(parsed)) {
    outputs.set('result', defaultVal)
    outputs.set('valid', 0)
    return outputs
  }

  outputs.set('result', parsed)
  outputs.set('valid', 1)
  return outputs
}

export default defineNode({ ...declaration, executor })
