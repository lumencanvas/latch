import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getByPath } from '../../shared/data/pathHelpers'
import declaration from '@/registry/data/object-has/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const pathInput = ctx.inputs.get('path') as string | undefined
  const defaultPath = (ctx.controls.get('defaultPath') as string) ?? ''

  const path = pathInput ?? defaultPath
  const { found } = getByPath(obj, path)

  return new Map<string, unknown>([['result', found ? 1 : 0]])
}

export default defineNode({ ...declaration, executor })
