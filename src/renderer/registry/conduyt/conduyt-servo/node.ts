import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS } from '../shared'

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

export default defineNode({ definition })
