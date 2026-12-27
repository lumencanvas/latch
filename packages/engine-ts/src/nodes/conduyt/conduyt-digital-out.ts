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
import declaration from '@/registry/conduyt/conduyt-digital-out/node'

const state = conduytNodeState<null>('conduyt-digital-out')

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => null)
  if (board) {
    const pin = Math.max(0, Math.round(ctx.num('pin', 13)))
    if (ensureSetup(st, board, `out:${pin}`, null, (d) => d.pin(pin).mode('output'))) {
      const v = ctx.bool('value', false) !== ctx.bool('invert', false) ? 1 : 0
      if (changedFor(st, board, 'v', [pin, v])) sendFor(st, board, 'v', (d) => d.pin(pin).write(v))
    }
  }
  return new Map<string, unknown>([['error', shownError(st, board, ctx)]])
}

export default defineNode({ ...declaration, executor })
