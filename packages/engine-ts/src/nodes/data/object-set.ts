import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { setByPath } from '../../shared/data/pathHelpers'
import declaration from '@/registry/data/object-set/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object') ?? {}
  const pathInput = ctx.inputs.get('path') as string | undefined
  const defaultPath = (ctx.controls.get('defaultPath') as string) ?? ''
  const value = ctx.inputs.get('value')

  const path = pathInput ?? defaultPath

  if (!path) {
    return new Map<string, unknown>([['result', obj]])
  }

  const result = setByPath(obj, path, value)
  return new Map<string, unknown>([['result', result]])
}

export default defineNode({ ...declaration, executor })
