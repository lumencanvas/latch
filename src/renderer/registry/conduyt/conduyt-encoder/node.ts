import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, ensureSetup, sendFor, shownError } from '../shared'
import { readEncoderCount } from '@/services/hardware/conduyt'

type Encoder = { attach(a: number, b: number): Promise<void>; read(): Promise<number>; reset(): Promise<void> }

const state = conduytNodeState<{ enc: Encoder | null; count: number | null; lastPoll: number; prev: number | null; resetHigh: boolean }>('conduyt-encoder')

/** Polled (the library's tick events can't be unsubscribed): 30 times a second. */
const POLL_MS = 33

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-encoder',
  name: 'Encoder',
  description: "Counts a rotary encoder's clicks, through the board firmware's encoder module.",
  icon: 'disc',
  inputs: [BOARD_INPUT, { id: 'reset', type: 'trigger', label: 'Reset', description: 'Back to 0' }],
  outputs: [
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'delta', type: 'number', label: 'Change', description: 'Clicks since the last frame (+ one way, − the other)' },
    { id: 'turned', type: 'trigger', label: 'Turned' },
    ERROR_OUTPUT,
  ],
  controls: [
    { id: 'pinA', type: 'number', label: 'Pin A', default: 2, props: { min: 0, max: 99, step: 1 } },
    { id: 'pinB', type: 'number', label: 'Pin B', default: 3, props: { min: 0, max: 99, step: 1 } },
  ],
  tags: [...COMMON_TAGS, 'encoder', 'rotary', 'knob', 'dial', 'jog', 'input'],
  info: {
    overview: 'Reads a rotary encoder on a CONDUYT board: Count goes up turning one way and down the other, without end, unlike a potentiometer. Change gives the clicks since the last frame, which suits scrolling, nudging a value or stepping through presets.',
    tips: ['Use interrupt-capable pins for A and B (2 and 3 on an Uno).', 'Change into an Accumulator or Counter steps a value; Count into Map Range turns it into a dial.'],
    pairsWith: ['conduyt-board', 'counter', 'map-range'],
  },
}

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

export default defineNode({ definition, executor })
