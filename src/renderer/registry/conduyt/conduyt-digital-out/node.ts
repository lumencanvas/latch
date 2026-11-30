import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, ensureSetup, sendFor, changedFor, shownError } from '../shared'

const state = conduytNodeState<null>('conduyt-digital-out')

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-digital-out',
  name: 'Digital Out',
  description: 'Turns a board pin on or off: an LED, a relay, a buzzer.',
  icon: 'toggle-right',
  inputs: [BOARD_INPUT, { id: 'value', type: 'boolean', label: 'On', description: 'On / off (numbers above 0 are on)' }],
  outputs: [ERROR_OUTPUT],
  controls: [
    { id: 'pin', type: 'number', label: 'Pin', default: 13, props: { min: 0, max: 99, step: 1 } },
    { id: 'value', type: 'toggle', label: 'On', default: false },
    { id: 'invert', type: 'toggle', label: 'Invert', default: false, description: 'For things that switch on when the pin is low (many relay boards)' },
  ],
  tags: [...COMMON_TAGS, 'digital', 'gpio', 'led', 'relay', 'output', 'pin'],
  info: {
    overview: 'Sets one pin of a CONDUYT board high (on) or low (off). Wire a Board into Board, then anything true/false or a number into On. The value is only sent when it changes.',
    tips: ['Pin 13 is the built-in LED on most Arduinos.', 'A Gate, Compare or a Button node makes a good On.', 'For brightness or speed use PWM Out instead.'],
    pairsWith: ['conduyt-board', 'compare', 'gate', 'button'],
  },
}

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

export default defineNode({ definition, executor })
