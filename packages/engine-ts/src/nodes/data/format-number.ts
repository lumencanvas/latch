import { defineNode } from '@/engine/defineNode'
import { defineNodeState } from '@/engine/nodeState'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { numberFormat } from '@/services/data/intl'
import declaration from '@/registry/data/format-number/node'

// Intl.NumberFormat construction is expensive; cache one per node keyed by its options.
const formatterCache = defineNodeState<{ key: string; nf: Intl.NumberFormat }>({ label: 'format-number' })

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.num('value', 0)
  const style = (ctx.controls.get('style') as string) ?? 'decimal'
  const currency = ((ctx.controls.get('currency') as string) ?? 'USD').trim() || 'USD'
  // Out-of-range decimals made Intl throw (RangeError), silently dropping ALL formatting.
  const decimals = Math.max(0, Math.min(20, Math.floor(ctx.num('decimals', 2))))
  const locale = ((ctx.controls.get('locale') as string) ?? '').trim()

  try {
    const key = `${locale}|${style}|${currency}|${decimals}`
    let fmt = formatterCache.get(ctx.nodeId)
    if (!fmt || fmt.key !== key) {
      fmt = { key, nf: numberFormat({ style, currency, decimals, locale }) }
      formatterCache.set(ctx.nodeId, fmt)
    }
    return new Map<string, unknown>([['result', fmt.nf.format(value)]])
  } catch (e) {
    // Invalid locale tag / currency code: keep a readable value and surface why.
    return new Map<string, unknown>([
      ['result', String(value)],
      ['_error', e instanceof Error ? e.message : 'Invalid number format'],
    ])
  }
}

export default defineNode({ ...declaration, executor })
