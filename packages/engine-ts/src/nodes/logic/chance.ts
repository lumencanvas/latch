import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { TRIGGER } from '@/engine/trigger'
import declaration from '@/registry/logic/chance/node'

/** Pure: does a roll `u` (0–1) come up Yes at probability `p`? */
export function rollsYes(u: number, p: number): boolean {
  return u < Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0))
}

const executor = (ctx: ExecutionContext) => {
  const fired = ctx.trig('trigger')
  let yes = false
  if (fired) yes = rollsYes(Math.random(), ctx.num('probability', 0.5))
  return new Map<string, unknown>([
    ['yes', fired && yes ? TRIGGER : 0],
    ['no', fired && !yes ? TRIGGER : 0],
    ...(fired ? [['last', yes] as [string, unknown]] : []),
  ])
}

export default defineNode({ ...declaration, executor })
