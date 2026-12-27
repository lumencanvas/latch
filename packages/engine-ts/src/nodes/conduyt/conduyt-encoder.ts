import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { attach, conduytNodeState, ensureSetup, sendFor, shownError } from '@/registry/conduyt/shared'
import { readEncoderCount } from '@/services/hardware/conduyt'
import declaration from '@/registry/conduyt/conduyt-encoder/node'

type Encoder = { attach(a: number, b: number): Promise<void>; read(): Promise<number>; reset(): Promise<void> }

const state = conduytNodeState<{ enc: Encoder | null; count: number | null; lastPoll: number; prev: number | null; resetHigh: boolean }>('conduyt-encoder')

/** Polled (the library's tick events can't be unsubscribed): 30 times a second. */
const POLL_MS = 33

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ enc: null, count: null, lastPoll: -Infinity, prev: null, resetHigh: false }))
  if (board) {
    const a = Math.max(0, Math.round(ctx.num('pinA', 2)))
    const b = Math.max(0, Math.round(ctx.num('pinB', 3)))
    const ready = ensureSetup(st, board, `${a}:${b}`, 'encoder', async (d) => {
      const { ConduytEncoder } = await import('conduyt-js/modules/encoder')
      const e = new ConduytEncoder(d) as Encoder
      await e.attach(a, b)
      st.extra.enc = e
    })
    const e = st.extra.enc
    if (ready && e) {
      const resetNow = ctx.inputs.get('reset')
      const high = resetNow === true || (typeof resetNow === 'number' && resetNow > 0)
      if (high && !st.extra.resetHigh) sendFor(st, board, 'reset', async () => { await e.reset(); st.extra.count = 0; st.extra.prev = 0 })
      st.extra.resetHigh = high
      const now = performance.now()
      if (now - st.extra.lastPoll >= POLL_MS) {
        st.extra.lastPoll = now
        // Not e.read(): the SDK decodes the firmware's reply from the wrong byte (see readEncoderCount).
        sendFor(st, board, 'read', async (d) => { st.extra.count = await readEncoderCount(d) })
      }
    }
  }
  const count = st.extra.count
  const delta = count === null || st.extra.prev === null ? 0 : count - st.extra.prev
  if (count !== null) st.extra.prev = count
  return new Map<string, unknown>([
    ['count', count ?? 0],
    ['delta', delta],
    ['turned', delta !== 0 ? 1 : 0],
    ['error', shownError(st, board, ctx)],
  ])
}

export default defineNode({ ...declaration, executor })
