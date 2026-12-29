import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { EASINGS } from '@/utils/easings'
import declaration from '@/registry/math/easing/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const curve = (ctx.controls.get('curve') as string) ?? 'in-out-cubic'
  const clampInput = (ctx.controls.get('clampInput') as boolean) ?? true

  let t = (ctx.inputs.get('t') as number) ?? 0
  if (clampInput) t = Math.max(0, Math.min(1, t))

  const fn = EASINGS[curve] ?? EASINGS['linear']
  return new Map<string, unknown>([['value', fn(t)]])
}

export default defineNode({ ...declaration, executor })
