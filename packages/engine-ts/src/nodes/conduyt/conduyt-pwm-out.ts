import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import {
  attach,
  conduytNodeState,
  ensureSetup,
  sendFor,
  changedFor,
  shownError,
} from '@/registry/conduyt/shared'
import declaration from '@/registry/conduyt/conduyt-pwm-out/node'

const state = conduytNodeState<null>('conduyt-pwm-out')

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => null)
  if (board) {
    const pin = Math.max(0, Math.round(ctx.num('pin', 9)))
    if (ensureSetup(st, board, `pwm:${pin}`, null, (d) => d.pin(pin).mode('pwm'))) {
      const raw = ctx.num('value', 0)
      const v = Math.round(Math.max(0, Math.min(255, ctx.str('range', 'unit') === 'byte' ? raw : raw * 255)))
      if (changedFor(st, board, 'v', [pin, v])) sendFor(st, board, 'v', (d) => d.pin(pin).write(v))
    }
  }
  return new Map<string, unknown>([['error', shownError(st, board, ctx)]])
}

export default defineNode({ ...declaration, executor })
