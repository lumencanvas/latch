import { defineNode } from '@/engine/defineNode'
import { parseLooseJson, sameValue } from '../../shared/data/valueHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-contains/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')
  const value = ctx.inputs.get('value') ?? parseLooseJson(ctx.controls.get('value'))
  const outputs = new Map<string, unknown>()

  if (!Array.isArray(array)) {
    outputs.set('result', 0)
    outputs.set('index', -1)
    return outputs
  }

  const index = array.findIndex((item) => sameValue(item, value))

  outputs.set('result', index !== -1 ? 1 : 0)
  outputs.set('index', index)
  return outputs
}

export default defineNode({ ...declaration, executor })
