import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, shownError } from '../shared'

const state = conduytNodeState<{ last: boolean | null }>('conduyt-digital-in')

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-digital-in',
  name: 'Digital In',
  description: 'Reads a button, switch or sensor pin on the board.',
  icon: 'square-dot',
  inputs: [BOARD_INPUT],
  outputs: [
    { id: 'pressed', type: 'boolean', label: 'Pressed', description: 'On while pressed (Pressed Reads Low taken into account)' },
    { id: 'down', type: 'trigger', label: 'Down', description: 'Fires when pressed' },
    { id: 'up', type: 'trigger', label: 'Up', description: 'Fires when released' },
    { id: 'raw', type: 'number', label: 'Raw', description: 'The pin as read: 0 or 1' },
    ERROR_OUTPUT,
  ],
  controls: [
    { id: 'pin', type: 'text', label: 'Pin', default: '2', description: 'A number, or A0–A15' },
    { id: 'pullup', type: 'toggle', label: 'Pull-up', default: true, description: "Uses the board's pull-up resistor: wire the button between the pin and GND, no resistor needed" },
    { id: 'activeLow', type: 'toggle', label: 'Pressed Reads Low', default: true, description: 'With a pull-up, a pressed button reads 0' },
  ],
  tags: [...COMMON_TAGS, 'digital read', 'button', 'switch', 'gpio', 'input', 'pin', 'pir', 'reed'],
  info: {
    overview: 'Reads one pin of a CONDUYT board about 40 times a second. With Pull-up on (the default), a button wired from the pin to GND just works: Pressed is on while it is held, and Down / Up fire on each press and release.',
    tips: ['Down into a Counter, Toggle or Sampler trigger makes a physical controller.', 'PIR motion sensors and reed switches work too (turn Pressed Reads Low off for sensors that go high).'],
    pairsWith: ['conduyt-board', 'counter', 'toggle', 'sampler'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ last: null }))
  let raw: number | null = null
  if (board) {
    const pullup = ctx.bool('pullup', true)
    board.watch(st.owner, ctx.str('pin', '2').trim() || '2', pullup ? 'pullup' : 'digital')
    raw = board.value(st.owner)
  }
  const pressed = raw === null ? false : (raw !== 0) !== ctx.bool('activeLow', true)
  const was = st.extra.last
  st.extra.last = raw === null ? null : pressed
  return new Map<string, unknown>([
    ['pressed', pressed],
    ['down', was === false && pressed ? 1 : 0],
    ['up', was === true && !pressed ? 1 : 0],
    ['raw', raw ?? 0],
    ['error', shownError(st, board, ctx) || board?.readError(st.owner) || ''],
  ])
}

export default defineNode({ definition, executor })
