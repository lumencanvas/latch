import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { chooseBoardPort } from '@/services/hardware/conduyt'
import { BOARD_EXPLICIT_VERSION } from '@/utils/legacyNodeData'

const LEGACY = { legacyPins: true }

const definition: NodeDefinition = {
  id: 'conduyt-board',
  name: 'CONDUYT Board',
  version: '2.0.0',
  category: 'conduyt',
  alsoIn: ['connectivity'],
  description: 'Connects to a microcontroller running CONDUYT firmware over USB, for the CONDUYT pin and module nodes.',
  icon: 'cpu',
  platforms: ['web', 'electron'],
  requires: ['serial'],
  // The built-in pins' ports show only with Built-in pins on (or while wired: older flows).
  inputs: [
    { id: 'out', type: 'number', label: 'Output', description: 'Value for the output pin: on/off (digital) or 0–255 (PWM)', when: LEGACY },
    { id: 'angle', type: 'number', label: 'Servo Angle', description: '0–180 degrees', when: LEGACY },
    { id: 'colors', type: 'any', label: 'Pixel Colors', description: 'One colour for the whole strip, or a list (one per pixel): "#ff8000", [255,128,0] or 0–1 values', when: LEGACY },
  ],
  outputs: [
    { id: 'device', type: 'device', label: 'Board', description: 'Wire into the CONDUYT pin and module nodes (Digital Out, Analog In, Servo, NeoPixel …)' },
    { id: 'connected', type: 'boolean', label: 'Connected' },
    { id: 'board', type: 'string', label: 'Firmware', description: 'Firmware name and version' },
    { id: 'modules', type: 'array', label: 'Modules', description: 'What the firmware can drive (servo, neopixel …)' },
    { id: 'datastreams', type: 'array', label: 'Datastreams', description: 'Named values the firmware declares (for the Datastream node)' },
    { id: 'error', type: 'string', label: 'Error' },
    { id: 'in', type: 'number', label: 'Input', description: 'Built-in pins (older flows): the input pin, 0/1 digital, 0–1023 analog', when: LEGACY },
    { id: 'inNorm', type: 'number', label: 'Input 0–1', description: 'Built-in pins (older flows): analog input scaled to 0–1', when: LEGACY },
  ],
  controls: [
    { id: 'baudRate', type: 'select', label: 'Baud Rate', default: 115200, props: { options: [9600, 57600, 115200, 230400, 460800] } },
    { id: 'legacyPins', type: 'toggle', label: 'Built-in Pins', default: false, description: "The pins this node drove itself before the CONDUYT category (1.6 flows). New flows: use the pin and module nodes." },
    { id: 'outPin', type: 'number', label: 'Output Pin', default: 13, description: '-1: none', props: { min: -1, step: 1 }, when: LEGACY },
    { id: 'outMode', type: 'select', label: 'Output as', default: 'digital', props: { options: [{ value: 'digital', label: 'On / off' }, { value: 'pwm', label: 'PWM 0–255' }] }, when: LEGACY },
    { id: 'inPin', type: 'text', label: 'Input Pin', default: 'A0', description: 'A number, or A0–A15 (empty: none)', when: LEGACY },
    { id: 'inMode', type: 'select', label: 'Input as', default: 'analog', props: { options: [{ value: 'analog', label: 'Analog' }, { value: 'digital', label: 'Digital' }, { value: 'pullup', label: 'Digital, pull-up' }] }, when: LEGACY },
    { id: 'servoPin', type: 'number', label: 'Servo Pin', default: -1, description: '-1: none', props: { min: -1, step: 1 }, when: LEGACY },
    { id: 'pixelPin', type: 'number', label: 'NeoPixel Pin', default: -1, description: '-1: none', props: { min: -1, step: 1 }, when: LEGACY },
    { id: 'pixelCount', type: 'number', label: 'Pixels', default: 8, props: { min: 1, max: 512, step: 1 }, when: LEGACY },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'choose', label: 'Choose board…' }] },
      { widgets: [{ type: 'readout', bind: 'board', source: 'output', label: 'Board' }] },
      { when: LEGACY, inline: true, widgets: [{ type: 'number', bind: 'outPin', label: 'Out pin' }, { type: 'select', bind: 'outMode', label: 'As' }] },
      { when: LEGACY, inline: true, widgets: [{ type: 'text', bind: 'inPin', label: 'In pin' }, { type: 'select', bind: 'inMode', label: 'As' }] },
      { when: LEGACY, inline: true, widgets: [{ type: 'number', bind: 'servoPin', label: 'Servo' }, { type: 'number', bind: 'pixelPin', label: 'Pixels' }] },
      { surfaces: ['panel'], widgets: [{ type: 'select', bind: 'baudRate', label: 'Baud Rate' }] },
      { surfaces: ['panel'], widgets: [{ type: 'toggle', bind: 'legacyPins', label: 'Built-in Pins' }] },
      { surfaces: ['panel'], when: { legacyPins: true }, widgets: [{ type: 'number', bind: 'pixelCount', label: 'Pixels' }] },
    ],
  },
  tags: ['conduyt', 'arduino', 'esp32', 'pico', 'microcontroller', 'gpio', 'pwm', 'servo', 'neopixel', 'led', 'sensor', 'serial', 'firmata', 'hardware'],
  info: {
    overview:
      'Connects to a microcontroller (Arduino, ESP32, Pico and others) running CONDUYT firmware, over USB. Press Choose board… once; after that Play connects by itself. Wire its Board output into the CONDUYT nodes, one per thing you want the board to do: Digital Out / In, PWM Out, Analog In, Servo, NeoPixel, OLED Text, DHT, Encoder, Stepper and Datastream. They share this one connection. Firmware and Modules say what the board supports. Needs Chrome, Edge or the desktop app.',
    tips: [
      'One Board node per physical board; wire its Board output into as many pin and module nodes as you like.',
      'Modules (servo, NeoPixel, OLED…) come from the firmware: Modules lists the ones yours has.',
      'Flash the firmware first: see the CONDUYT project for one-click flashing.',
      'Flows from 1.6 keep this node\'s built-in pins (the Built-in pins toggle).',
    ],
    pairsWith: ['conduyt-digital-out', 'conduyt-analog-in', 'conduyt-servo', 'conduyt-neopixel'],
  },
}

export default defineNode({
  definition,
  // 2: saved with an explicit `legacyPins` (utils/legacyNodeData.ts decides it only below 2).
  version: BOARD_EXPLICIT_VERSION,
  // Saved flows from before the CONDUYT category get `legacyPins` from their wires when they load
  // (utils/legacyNodeData.ts): saved data has no version, so a migrate() here could never tell.
  actions: {
    choose: async (nodeId) => {
      if (!(await chooseBoardPort(nodeId))) return 'No board chosen'
      return 'Board chosen: press Play to connect (or it connects now if playing)'
    },
  },
})
