import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import {
  formatLib,
  formatLoadError,
  memo,
  parseCsv,
  writeCsv,
  type MemoSlot,
  type Result,
} from '@/services/data/formats'
import declaration from '@/registry/data/csv/node'

/** Per node: the last parse and write, so unchanged input isn't redone every frame. */
export const csvState = defineNodeState<{ read: MemoSlot<Result<{ rows: unknown[]; columns: string[] }>>; write: MemoSlot<Result<string>> }>({ label: 'csv' })

const executor = (ctx: ExecutionContext) => {
  const s = csvState.getOrCreate(ctx.nodeId, () => ({ read: {}, write: {} }))
  const lib = formatLib('csv')
  const out = new Map<string, unknown>([['rows', []], ['columns', []], ['count', 0], ['text', ''], ['error', formatLoadError('csv') ?? '']])
  if (!lib) return out
  const header = ctx.bool('header', true)
  const delimiter = ctx.str('delimiter', '')
  const text = ctx.str('text', '')
  let error = ''
  if (text) {
    const typed = ctx.bool('typed', true)
    const r = memo(s.read, [text, header, typed, delimiter], () => parseCsv(lib, text, { header, typed, delimiter }))
    out.set('rows', r.value.rows).set('columns', r.value.columns).set('count', r.value.rows.length)
    error = r.error ?? ''
  }
  const data = ctx.inputs.get('data')
  if (data !== undefined && data !== null) {
    const w = memo(s.write, [data, header, delimiter], () => writeCsv(lib, data, { header, delimiter }))
    out.set('text', w.value)
    error ||= w.error ?? ''
  }
  return out.set('error', error)
}

export default defineNode({ ...declaration, executor })
