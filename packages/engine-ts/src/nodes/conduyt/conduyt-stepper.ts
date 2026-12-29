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
import declaration from '@/registry/conduyt/conduyt-stepper/node'

type Stepper = {
  config(step: number, dir: number, en: number, stepsPerRev?: number): Promise<void>
  moveTo(position: number, speedHz: number): Promise<void>
  stop(): Promise<void>
}

/** `seen`: the board's arrival count this node has handled (-1: not looked yet). */
interface StepperState { stepper: Stepper | null; target: number | null; position: number; moving: boolean; seen: number; stopHigh: boolean }

const state = conduytNodeState<StepperState>('conduyt-stepper', (st, board) => {
  const s = st.extra.stepper
  if (s && st.extra.moving) void board.run(() => s.stop()).catch(() => {})
})

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ stepper: null, target: null, position: 0, moving: false, seen: -1, stopHigh: false }))
  let done = false
  if (board) {
    const step = Math.round(ctx.num('stepPin', 2))
    const dir = Math.round(ctx.num('dirPin', 5))
    const en = Math.round(ctx.num('enablePin', 8))
    const perRev = Math.max(1, Math.round(ctx.num('stepsPerRev', 200)))
    const ready = ensureSetup(st, board, `${step}:${dir}:${en}:${perRev}`, 'stepper', async (d) => {
      const { ConduytStepper } = await import('conduyt-js/modules/stepper')
      const s = new ConduytStepper(d) as Stepper
      await s.config(step, dir, en, perRev)
      st.extra.stepper = s
    })
    const s = st.extra.stepper
    if (ready && s) {
      const stopIn = ctx.inputs.get('stop')
      const stopHigh = stopIn === true || (typeof stopIn === 'number' && stopIn > 0)
      if (stopHigh && !st.extra.stopHigh) {
        board.forget(`${st.owner}:target`)
        sendFor(st, board, 'target', async () => { await s.stop(); st.extra.moving = false })
      }
      st.extra.stopHigh = stopHigh
      const raw = ctx.num('position', 0)
      const target = Math.round(ctx.str('units', 'steps') === 'turns' ? raw * perRev : raw)
      const speed = Math.max(1, ctx.num('speed', 400))
      if (!stopHigh && changedFor(st, board, 'target', [target, speed])) {
        st.extra.target = target
        st.extra.moving = true
        sendFor(st, board, 'target', () => s.moveTo(target, speed))
      }
    }
    // Arrivals are counted by the board (not the SDK's onDone, which misses firmware 1.0's events).
    const arrived = board.stepperDone
    if (st.extra.seen < 0) st.extra.seen = arrived.count
    else if (arrived.count !== st.extra.seen) {
      st.extra.seen = arrived.count
      st.extra.position = arrived.position
      st.extra.moving = false
      done = true
    }
  }
  return new Map<string, unknown>([
    ['position', st.extra.position],
    ['moving', st.extra.moving],
    ['done', done ? 1 : 0],
    ['error', shownError(st, board, ctx)],
  ])
}

export default defineNode({ ...declaration, executor })
