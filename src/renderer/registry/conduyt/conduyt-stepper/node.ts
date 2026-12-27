import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS } from '../shared'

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
    { id: 'stepsPerRev', type: 'number', label: 'Steps per Turn', default: 200, props: { min: 1, max: 100000, step: 1 } },
    { id: 'stepPin', type: 'number', label: 'STEP Pin', default: 2, props: { min: 0, max: 99, step: 1 } },
    { id: 'dirPin', type: 'number', label: 'DIR Pin', default: 5, props: { min: 0, max: 99, step: 1 } },
    { id: 'enablePin', type: 'number', label: 'ENABLE Pin', default: 8, props: { min: 0, max: 255, step: 1 } },
  ],
  tags: [...COMMON_TAGS, 'stepper', 'motor', 'a4988', 'drv8825', 'tmc', 'cnc', 'position', 'kinetic', 'output'],
  info: {
    overview: "Drives a stepper motor through a STEP/DIR driver (A4988, DRV8825, TMC…) on a CONDUYT board. Set Position and it moves there at Speed; changing Position on the way sends the new target. Arrived fires when it gets there. The firmware's module drives one stepper per board.",
    tips: ['Units: Turns with Steps per turn set (200 for most motors, times your microstepping) makes 1 = one full turn.', 'A Sequencer or Counter into Position steps a turntable through stops for a kinetic piece.', 'Stopped on Stop and delete.'],
    pairsWith: ['conduyt-board', 'counter', 'sequencer', 'map-range'],
  },
}

export default defineNode({ definition })
