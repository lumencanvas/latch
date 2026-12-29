import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { memo, selectHtml, type MemoSlot, type Result } from '@/services/data/formats'
import declaration from '@/registry/data/html-select/node'

/** Per node: the last selection, redone only when the page or selector changes. */
export const htmlSelectState = defineNodeState<MemoSlot<Result<string[]>>>({ label: 'html-select' })

const executor = (ctx: ExecutionContext) => {
  const slot = htmlSelectState.getOrCreate(ctx.nodeId, () => ({}))
  const html = ctx.str('html', '')
  const selector = ctx.str('selector', 'h1')
  const attribute = ctx.str('attribute', '')
  const r = html ? memo(slot, [html, selector, attribute], () => selectHtml(html, selector, attribute)) : { value: [], error: null }
  return new Map<string, unknown>([
    ['first', r.value[0] ?? ''],
    ['all', r.value],
    ['count', r.value.length],
    ['error', r.error ?? ''],
  ])
}

export default defineNode({ ...declaration, executor })
