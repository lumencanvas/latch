import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, ensureSetup, sendFor, changedFor, shownError } from '../shared'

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

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-stepper',
  name: 'Stepper',
  description: "Moves a stepper motor to a position through a step/dir driver, with the board firmware's stepper module.",
  icon: 'cog',
  inputs: [
    BOARD_INPUT,
    { id: 'position', type: 'number', label: 'Position', description: 'Where to go, in steps (or turns, with Units set so)' },
    { id: 'speed', type: 'number', label: 'Speed', description: 'Steps per second' },
    { id: 'stop', type: 'trigger', label: 'Stop', description: 'Stop now' },
  ],
  outputs: [
    { id: 'position', type: 'number', label: 'Position', description: 'Where it last arrived' },
    { id: 'moving', type: 'boolean', label: 'Moving' },
    { id: 'done', type: 'trigger', label: 'Arrived' },
    ERROR_OUTPUT,
  ],
  controls: [
    { id: 'position', type: 'number', label: 'Position', default: 0, props: { step: 1 } },
    { id: 'units', type: 'select', label: 'Units', default: 'steps', props: { options: [{ value: 'steps', label: 'Steps' }, { value: 'turns', label: 'Turns' }] } },
    { id: 'speed', type: 'number', label: 'Speed (steps/s)', default: 400, props: { min: 1, max: 20000, step: 1 } },
    { id: 'stepsPerRev', type: 'number', label: 'Steps per turn', default: 200, props: { min: 1, max: 100000, step: 1 } },
    { id: 'stepPin', type: 'number', label: 'STEP pin', default: 2, props: { min: 0, max: 99, step: 1 } },
    { id: 'dirPin', type: 'number', label: 'DIR pin', default: 5, props: { min: 0, max: 99, step: 1 } },
    { id: 'enablePin', type: 'number', label: 'ENABLE pin', default: 8, props: { min: 0, max: 255, step: 1 } },
  ],
  tags: [...COMMON_TAGS, 'stepper', 'motor', 'a4988', 'drv8825', 'tmc', 'cnc', 'position', 'kinetic', 'output'],
  info: {
    overview: "Drives a stepper motor through a STEP/DIR driver (A4988, DRV8825, TMC…) on a CONDUYT board. Set Position and it moves there at Speed; changing Position on the way sends the new target. Arrived fires when it gets there. The firmware's module drives one stepper per board.",
    tips: ['Units: Turns with Steps per turn set (200 for most motors, times your microstepping) makes 1 = one full turn.', 'A Sequencer or Counter into Position steps a turntable through stops for a kinetic piece.', 'Stopped on Stop and delete.'],
    pairsWith: ['conduyt-board', 'counter', 'sequencer', 'map-range'],
  },
}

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

export default defineNode({ definition, executor })
