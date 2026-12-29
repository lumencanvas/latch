import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import {
  formatLib,
  formatLoadError,
  memo,
  parseXml,
  writeXml,
  type MemoSlot,
  type Result,
} from '@/services/data/formats'
import declaration from '@/registry/data/xml/node'

/** Per node: the last parse and write. */
export const xmlState = defineNodeState<{ read: MemoSlot<Result<unknown>>; write: MemoSlot<Result<string>> }>({ label: 'xml' })

const executor = (ctx: ExecutionContext) => {
  const s = xmlState.getOrCreate(ctx.nodeId, () => ({ read: {}, write: {} }))
  const lib = formatLib('xml')
  const out = new Map<string, unknown>([['data', null], ['text', ''], ['error', formatLoadError('xml') ?? '']])
  if (!lib) return out
  let error = ''
  const text = ctx.str('text', '')
  if (text.trim()) {
    const r = memo(s.read, [text], () => parseXml(lib, text))
    out.set('data', r.value)
    error = r.error ?? ''
  }
  const data = ctx.inputs.get('data')
  if (data !== undefined && data !== null) {
    const pretty = ctx.bool('pretty', true)
    const w = memo(s.write, [data, pretty], () => writeXml(lib, data, pretty))
    out.set('text', w.value)
    error ||= w.error ?? ''
  }
  return out.set('error', error)
}

export default defineNode({ ...declaration, executor })
