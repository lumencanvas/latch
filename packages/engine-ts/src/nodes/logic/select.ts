import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/logic/select/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const index = Math.floor(ctx.num('index', 0))
  const a = ctx.inputs.get('a')
  const b = ctx.inputs.get('b')
  const c = ctx.inputs.get('c')
  const d = ctx.inputs.get('d')

  // Index the FIXED 4-slot array so Index maps to the labeled ports (0→A … 3→D). Filtering out
  // undefined slots collapsed the gaps, so with A and C connected, Index 1 wrongly returned C.
  // An unconnected selected slot yields undefined, as expected.
  const inputs = [a, b, c, d]
  const selected = inputs[Math.max(0, Math.min(index, inputs.length - 1))]

  return new Map([['result', selected]])
}

export default defineNode({ ...declaration, executor })
