import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS } from '../shared'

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

export default defineNode({ definition })
