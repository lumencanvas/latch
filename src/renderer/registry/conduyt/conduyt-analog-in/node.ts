import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS } from '../shared'

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-analog-in',
  name: 'Analog In',
  description: 'Reads a knob, slider, light or other analog sensor on the board, as 0–1.',
  icon: 'gauge',
  inputs: [BOARD_INPUT],
  outputs: [
    { id: 'value', type: 'number', label: 'Value', description: '0–1' },
    { id: 'raw', type: 'number', label: 'Raw', description: 'As the board reads it (0–1023 or 0–4095)' },
    ERROR_OUTPUT,
  ],
  controls: [
    { id: 'pin', type: 'text', label: 'Pin', default: 'A0', description: "The pin's number (an Uno's A0 is 14), or A0–A15 on boards that number analog pins from 0" },
    { id: 'resolution', type: 'select', label: 'Board ADC', default: 1023, props: { options: [{ value: 1023, label: '10-bit (Arduino, 0–1023)' }, { value: 4095, label: '12-bit (ESP32, Pico, 0–4095)' }] } },
    { id: 'smoothing', type: 'slider', label: 'Smoothing', default: 0.5, props: { min: 0, max: 0.98, step: 0.01 }, description: 'Steadies a jittery sensor; higher is smoother but slower' },
  ],
  tags: [...COMMON_TAGS, 'analog read', 'adc', 'potentiometer', 'knob', 'sensor', 'ldr', 'input', 'pin'],
  info: {
    overview: 'Reads an analog pin of a CONDUYT board about 40 times a second and gives it as 0–1, smoothed. Potentiometers, light sensors (LDR), flex and force sensors, joysticks: anything that turns into a voltage.',
    tips: ["Type the pin's number: on an Uno, Nano or Uno R4, A0 is 14 (on a Mega, 54). If the pin can't read analog, the node lists the board's pins that can.", 'Value into a Map Range drives any control in the flow.', 'Set Board ADC to 12-bit on an ESP32 or Pico, or the value only reaches a quarter.', 'Turn Smoothing down for fast gestures, up for slow sensors.'],
    pairsWith: ['conduyt-board', 'map-range', 'smooth'],
  },
}

export default defineNode({ definition })
