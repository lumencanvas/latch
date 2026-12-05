import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, ensureSetup, sendFor, changedFor, shownError } from '../shared'

type Servo = { attach(pin: number, minUs?: number, maxUs?: number): Promise<void>; write(a: number): Promise<void>; detach(): Promise<void> }

const state = conduytNodeState<{ servo: Servo | null }>('conduyt-servo', (st, board) => {
  const s = st.extra.servo
  if (s) void board.run(() => s.detach()).catch(() => {})
})

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-servo',
  name: 'Servo',
  description: "Turns a hobby servo to an angle, through the board firmware's servo module.",
  icon: 'rotate-cw',
  inputs: [BOARD_INPUT, { id: 'angle', type: 'number', label: 'Angle', description: '0–180 degrees' }],
  outputs: [ERROR_OUTPUT],
  controls: [
    { id: 'pin', type: 'number', label: 'Pin', default: 9, props: { min: 0, max: 99, step: 1 } },
    { id: 'angle', type: 'slider', label: 'Angle', default: 90, props: { min: 0, max: 180, step: 1 } },
    { id: 'minUs', type: 'number', label: 'Min Pulse (µs)', default: 544, props: { min: 300, max: 1500, step: 1 } },
    { id: 'maxUs', type: 'number', label: 'Max Pulse (µs)', default: 2400, props: { min: 1500, max: 3000, step: 1 } },
  ],
  tags: [...COMMON_TAGS, 'servo', 'motor', 'angle', 'robot', 'puppet', 'output'],
  info: {
    overview: "Moves a hobby servo on a CONDUYT board to Angle (0–180°). Uses the firmware's servo module, which drives one servo per board. Angles are sent only when they change, newest first, so a fast LFO doesn't queue up moves.",
    tips: ['Power bigger servos from their own supply (common ground with the board).', 'If the servo buzzes at the ends, narrow Min / Max pulse.', 'Face Tracking or a mouse X into Map Range into Angle makes a head that follows.'],
    pairsWith: ['conduyt-board', 'map-range', 'lfo', 'smooth'],
  },
}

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

export default defineNode({ definition, executor })
