import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import declaration from '@/registry/subflows/replicator/node'

const executor = (ctx: ExecutionContext) => {
  const why = ctx.controls.get('_expandError')
  if (typeof why === 'string' && why) return new Map<string, unknown>([['_error', why]])
  const count = Number(ctx.controls.get('_copies')) || 0
  const ports = (ctx.controls.get('_dynamicOutputs') as Array<{ id: string }> | undefined) ?? []
  const out = new Map<string, unknown>()
  for (const { id } of ports) {
    const list: unknown[] = []
    for (let k = 0; k < count; k++) list.push(ctx.inputs.get(`${id}#${k}`))
    out.set(id, list)
  }
  return out
}

export default defineNode({ ...declaration, executor })
