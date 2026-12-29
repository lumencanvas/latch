import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { envelopeExecutor } from '../../shared/audio/shared'
import declaration from '@/registry/audio/envelope-visual/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  // Uses the same logic as envelopeExecutor
  return envelopeExecutor(ctx)
}

export default defineNode({ ...declaration, executor })
