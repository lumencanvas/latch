import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, ensureSetup, sendFor, changedFor, shownError } from '../shared'

const state = conduytNodeState<null>('conduyt-pwm-out')

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-pwm-out',
  name: 'PWM Out',
  description: 'Drives a board pin with PWM: dim an LED, set a motor speed.',
  icon: 'activity',
  inputs: [BOARD_INPUT, { id: 'value', type: 'number', label: 'Level', description: '0–1 (or 0–255 with Range set so)' }],
  outputs: [ERROR_OUTPUT],
  controls: [
    { id: 'pin', type: 'number', label: 'Pin', default: 9, props: { min: 0, max: 99, step: 1 } },
    { id: 'value', type: 'slider', label: 'Level', default: 0, props: { min: 0, max: 1, step: 0.001 } },
    { id: 'range', type: 'select', label: 'Range', default: 'unit', props: { options: [{ value: 'unit', label: '0–1' }, { value: 'byte', label: '0–255' }] } },
  ],
  tags: [...COMMON_TAGS, 'pwm', 'analog write', 'dimmer', 'fade', 'motor', 'output', 'pin'],
  info: {
    overview: 'Sets the duty cycle of a PWM pin on a CONDUYT board, which reads as brightness for an LED or speed for a motor (through a driver). Level is 0–1 by default; the board gets 0–255. Sent only when the level changes, newest value first on a slow link.',
    tips: ['Only some pins do PWM (marked ~ on Arduino boards).', 'An LFO into Level breathes an LED.', 'Audio Analyzer level into Level makes a light that follows the music.'],
    pairsWith: ['conduyt-board', 'lfo', 'slider', 'audio-analyzer'],
  },
}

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

export default defineNode({ definition, executor })
