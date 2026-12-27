import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { sameValue } from '../../shared/data/valueHelpers'
import declaration from '@/registry/logic/changed/node'

// Co-located (was utility.ts changedExecutor): the per-frame JSON.stringify compare threw on
// cyclic values and serialized textures every frame; sameValue never throws and treats
// NaN === NaN (a NaN-holding source no longer reads as "changed" every frame).
export const changedPrev = defineNodeState<{ value: unknown }>({ label: 'changed' })

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const prev = changedPrev.get(ctx.nodeId)
  const threshold = ctx.num('threshold', 0)
  // Deadband (1.4): measured from the last value passed on, so a slow drift still adds up.
  if (threshold > 0 && typeof value === 'number' && typeof prev?.value === 'number' && Number.isFinite(value)) {
    const moved = Math.abs(value - prev.value) >= threshold
    if (moved) changedPrev.set(ctx.nodeId, { value })
    return new Map<string, unknown>([
      ['result', moved ? value : undefined],
      ['changed', moved ? 1 : 0],
    ])
  }
  const hasChanged = prev === undefined ? value !== undefined : !sameValue(value, prev.value)
  changedPrev.set(ctx.nodeId, { value })
  return new Map<string, unknown>([
    ['result', hasChanged ? value : undefined],
    ['changed', hasChanged ? 1 : 0],
  ])
}

export default defineNode({ ...declaration, executor })
