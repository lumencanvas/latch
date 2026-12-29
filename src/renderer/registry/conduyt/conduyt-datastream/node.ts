import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS } from '../shared'

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-datastream',
  name: 'Datastream',
  description: 'Reads or writes a named value the board firmware declares (temperature, setpoint, mode…).',
  icon: 'radio',
  inputs: [BOARD_INPUT, { id: 'value', type: 'any', label: 'Write', description: 'Sent to the board when it changes (writable datastreams only)' }],
  outputs: [
    { id: 'value', type: 'any', label: 'Value' },
    { id: 'unit', type: 'string', label: 'Unit' },
    { id: 'writable', type: 'boolean', label: 'Writable' },
    ERROR_OUTPUT,
  ],
  controls: [
    { id: 'name', type: 'text', label: 'Name', default: '', description: "As the firmware names it: the Board node's Datastreams output lists them" },
    { id: 'read', type: 'toggle', label: 'Read', default: true, description: 'Also ask the board for the value 10 times a second. Values the firmware sends by itself arrive either way.' },
  ],
  tags: [...COMMON_TAGS, 'datastream', 'firmware', 'variable', 'telemetry', 'setpoint', 'input', 'output'],
  info: {
    overview: "CONDUYT firmware can declare named values (datastreams) with a type and unit: a sensor reading, a setpoint, a mode. This node reads one (Value, 10 times a second) and, if the firmware made it writable, sends Write to it whenever Write changes.",
    tips: ['Check the Board node\'s Datastreams output for the names your firmware has.', 'A writable setpoint plus a read-back makes a thermostat or motor speed loop.'],
    pairsWith: ['conduyt-board', 'slider', 'format'],
  },
}

export default defineNode({ definition })
