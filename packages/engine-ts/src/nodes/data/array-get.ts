import { defineNode } from '@/engine/defineNode'
import { parseLooseJson } from '../../shared/data/valueHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-get/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')
  const index = Math.floor(ctx.num('index', 0))
  // Parse the default ONCE so both miss paths (not an array / out of range) emit the same
  // value: `5` → 5, `[1]` → [1], text stays text, empty → no value.
  const parsedDefault = parseLooseJson((ctx.controls.get('default') as string) ?? '')
  const outputs = new Map<string, unknown>()

  if (!Array.isArray(array)) {
    outputs.set('value', parsedDefault)
    outputs.set('found', 0)
    return outputs
  }

  // Support negative indexing
  const normalizedIndex = index < 0 ? array.length + index : index

  if (normalizedIndex >= 0 && normalizedIndex < array.length) {
    outputs.set('value', array[normalizedIndex])
    outputs.set('found', 1)
    return outputs
  }

  outputs.set('value', parsedDefault)
  outputs.set('found', 0)
  return outputs
}

export default defineNode({ ...declaration, executor })
