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
import declaration from '@/registry/conduyt/conduyt-servo/node'

type Servo = { attach(pin: number, minUs?: number, maxUs?: number): Promise<void>; write(a: number): Promise<void>; detach(): Promise<void> }

const state = conduytNodeState<{ servo: Servo | null }>('conduyt-servo', (st, board) => {
  const s = st.extra.servo
  if (s) void board.run(() => s.detach()).catch(() => {})
})

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ servo: null }))
  if (board) {
    const pin = Math.max(0, Math.round(ctx.num('pin', 9)))
    const minUs = Math.round(ctx.num('minUs', 544))
    const maxUs = Math.round(ctx.num('maxUs', 2400))
    const ready = ensureSetup(st, board, `${pin}:${minUs}:${maxUs}`, 'servo', async (d) => {
      const old = st.extra.servo
      if (old) await old.detach().catch(() => {})
      const { ConduytServo } = await import('conduyt-js/modules/servo')
      const s = new ConduytServo(d) as Servo
      await s.attach(pin, minUs, maxUs)
      st.extra.servo = s
    })
    if (ready && st.extra.servo) {
      const a = Math.round(Math.max(0, Math.min(180, ctx.num('angle', 90))))
      const s = st.extra.servo
      if (changedFor(st, board, 'a', a)) sendFor(st, board, 'a', () => s.write(a))
    }
  }
  return new Map<string, unknown>([['error', shownError(st, board, ctx)]])
}

export default defineNode({ ...declaration, executor })
