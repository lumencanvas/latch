import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import {
  formatLib,
  formatLoadError,
  memo,
  parseYaml,
  writeYaml,
  type MemoSlot,
  type Result,
} from '@/services/data/formats'
import declaration from '@/registry/data/yaml/node'

/** Per node: the last parse and write. */
export const yamlState = defineNodeState<{ read: MemoSlot<Result<unknown>>; write: MemoSlot<Result<string>> }>({ label: 'yaml' })

const executor = (ctx: ExecutionContext) => {
  const s = yamlState.getOrCreate(ctx.nodeId, () => ({ read: {}, write: {} }))
  const lib = formatLib('yaml')
  const out = new Map<string, unknown>([['data', null], ['text', ''], ['error', formatLoadError('yaml') ?? '']])
  if (!lib) return out
  let error = ''
  const text = ctx.str('text', '')
  if (text.trim()) {
    const r = memo(s.read, [text], () => parseYaml(lib, text))
    out.set('data', r.value)
    error = r.error ?? ''
  }
  const data = ctx.inputs.get('data')
  if (data !== undefined && data !== null) {
    const w = memo(s.write, [data], () => writeYaml(lib, data))
    out.set('text', w.value)
    error ||= w.error ?? ''
  }
  return out.set('error', error)
}

export default defineNode({ ...declaration, executor })
