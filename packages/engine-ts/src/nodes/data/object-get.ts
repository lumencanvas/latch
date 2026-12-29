import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getByPath } from '../../shared/data/pathHelpers'
import declaration from '@/registry/data/object-get/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const pathInput = ctx.inputs.get('path') as string | undefined
  const defaultPath = (ctx.controls.get('defaultPath') as string) ?? ''
  const defaultVal = (ctx.controls.get('default') as string) ?? ''
  const outputs = new Map<string, unknown>()

  const path = pathInput ?? defaultPath

  const { value, found } = getByPath(obj, path)

  if (found) {
    outputs.set('value', value)
    outputs.set('found', 1)
    return outputs
  }

  // Try to parse default as JSON
  let parsedDefault: unknown = defaultVal
  try {
    parsedDefault = JSON.parse(defaultVal)
  } catch {
    // Keep as string
  }

  outputs.set('value', parsedDefault)
  outputs.set('found', 0)
  return outputs
}

export default defineNode({ ...declaration, executor })
