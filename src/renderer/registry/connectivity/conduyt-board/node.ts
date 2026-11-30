import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { boardPort, chooseBoardPort, openBoard, toColors, type Board } from '@/services/hardware/conduyt'

/** Per node: the open connection (closed on Stop and delete; the chosen port stays for the session). */
export const conduytState = defineNodeState<{ board: Board | null; baud: number; erroredAt: number }>({
  label: 'conduyt-board',
  dispose: (s) => { void s.board?.close() },
})

const definition: NodeDefinition = {
  id: 'conduyt-board',
  name: 'CONDUYT Board',
  version: '1.0.0',
  category: 'connectivity',
  alsoIn: ['outputs', 'inputs'],
  description: 'Drives a microcontroller running CONDUYT firmware over USB: pins, sensors, a servo and NeoPixels.',
  icon: 'cpu',
  platforms: ['web', 'electron'],
  requires: ['serial'],
  inputs: [
    { id: 'out', type: 'number', label: 'Output', description: 'Value for the output pin: on/off (digital) or 0–255 (PWM)' },
    { id: 'angle', type: 'number', label: 'Servo angle', description: '0–180 degrees' },
    { id: 'colors', type: 'any', label: 'Pixel colors', description: 'One colour for the whole strip, or a list (one per pixel): "#ff8000", [255,128,0] or 0–1 values' },
  ],
  outputs: [
    { id: 'in', type: 'number', label: 'Input', description: 'The input pin: 0/1 digital, 0–1023 analog' },
    { id: 'inNorm', type: 'number', label: 'Input 0–1', description: 'Analog input scaled to 0–1' },
    { id: 'connected', type: 'boolean', label: 'Connected' },
    { id: 'board', type: 'string', label: 'Board', description: 'Firmware name and version' },
    { id: 'modules', type: 'array', label: 'Modules', description: 'What the firmware can drive (servo, neopixel …)' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'baudRate', type: 'select', label: 'Baud rate', default: 115200, props: { options: [9600, 57600, 115200, 230400, 460800] } },
    { id: 'outPin', type: 'number', label: 'Output pin', default: 13, description: '-1: none', props: { min: -1, step: 1 } },
    { id: 'outMode', type: 'select', label: 'Output as', default: 'digital', props: { options: [{ value: 'digital', label: 'On / off' }, { value: 'pwm', label: 'PWM 0–255' }] } },
    { id: 'inPin', type: 'text', label: 'Input pin', default: 'A0', description: 'A number, or A0–A15 (empty: none)' },
    { id: 'inMode', type: 'select', label: 'Input as', default: 'analog', props: { options: [{ value: 'analog', label: 'Analog' }, { value: 'digital', label: 'Digital' }, { value: 'pullup', label: 'Digital, pull-up' }] } },
    { id: 'servoPin', type: 'number', label: 'Servo pin', default: -1, description: '-1: none', props: { min: -1, step: 1 } },
    { id: 'pixelPin', type: 'number', label: 'NeoPixel pin', default: -1, description: '-1: none', props: { min: -1, step: 1 } },
    { id: 'pixelCount', type: 'number', label: 'Pixels', default: 8, props: { min: 1, max: 512, step: 1 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'choose', label: 'Choose board…' }] },
      { widgets: [{ type: 'readout', bind: 'board', source: 'output', label: 'Board' }] },
      { inline: true, widgets: [{ type: 'number', bind: 'outPin', label: 'Out pin' }, { type: 'select', bind: 'outMode', label: 'As' }] },
      { inline: true, widgets: [{ type: 'text', bind: 'inPin', label: 'In pin' }, { type: 'select', bind: 'inMode', label: 'As' }] },
      { inline: true, widgets: [{ type: 'number', bind: 'servoPin', label: 'Servo' }, { type: 'number', bind: 'pixelPin', label: 'Pixels' }] },
    ],
  },
  tags: ['conduyt', 'arduino', 'esp32', 'pico', 'microcontroller', 'gpio', 'pwm', 'servo', 'neopixel', 'led', 'sensor', 'serial', 'firmata', 'hardware'],
  info: {
    overview:
      'Talks to a microcontroller (Arduino, ESP32, Pico and others) running CONDUYT firmware, over USB. Press Choose board… once; after that Play connects by itself. Drive an output pin (on/off or PWM brightness), read an input pin (a button, or a sensor on an analog pin), turn a servo, and colour a NeoPixel strip. Board and Modules say what the firmware supports. Needs Chrome, Edge or the desktop app.',
    tips: [
      'A potentiometer on A0: Input 0–1 into a Map Range drives anything in the flow.',
      'Output as PWM with a Slider or LFO into Output fades an LED.',
      'Pixel colors takes a list from a gradient or audio spectrum, one colour per pixel.',
      'Flash the firmware first: see the CONDUYT project for one-click flashing.',
    ],
    pairsWith: ['slider', 'lfo', 'map-range', 'audio-analyzer', 'xy-pad'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const s = conduytState.getOrCreate(ctx.nodeId, () => ({ board: null, baud: 0, erroredAt: 0 }))
  const baud = Number(ctx.controls.get('baudRate') ?? 115200) || 115200
  if (s.board && s.baud !== baud) {
    void s.board.close() // the reopen below waits for this close to finish
    s.board = null
  }
  // A failed connection (unplugged, wrong firmware or baud) is tried again every few seconds.
  if (s.board?.status === 'error') {
    if (!s.erroredAt) s.erroredAt = performance.now()
    else if (performance.now() - s.erroredAt > 3000) {
      void s.board.close()
      s.board = null
      s.erroredAt = 0
    }
  }
  if (!s.board && boardPort(ctx.nodeId)) {
    s.baud = baud
    s.board = openBoard(ctx.nodeId, baud)
  }
  const b = s.board
  if (b?.status === 'connected') {
    const out = ctx.inputs.get('out')
    if (out !== undefined) b.setOutput(Math.round(ctx.num('outPin', 13)), ctx.str('outMode', 'digital') === 'pwm' ? 'pwm' : 'digital', typeof out === 'boolean' ? (out ? 1 : 0) : Number(out) || 0)
    const inMode = ctx.str('inMode', 'analog')
    b.setInput(ctx.str('inPin', 'A0').trim(), inMode === 'digital' ? 'digital' : inMode === 'pullup' ? 'pullup' : 'analog')
    const servoPin = Math.round(ctx.num('servoPin', -1))
    if (servoPin >= 0 || ctx.inputs.has('angle')) b.setServo(servoPin, ctx.num('angle', 90))
    const colors = ctx.inputs.get('colors')
    if (colors !== undefined) b.setPixels({ pin: Math.round(ctx.num('pixelPin', -1)), count: Math.round(ctx.num('pixelCount', 8)) }, toColors(colors))
  }
  const raw = b?.input ?? null
  const analog = ctx.str('inMode', 'analog') === 'analog'
  return new Map<string, unknown>([
    ['in', raw ?? 0],
    ['inNorm', raw === null ? 0 : analog ? Math.max(0, Math.min(1, raw / 1023)) : raw ? 1 : 0],
    ['connected', b?.status === 'connected'],
    ['board', b?.status === 'connected' ? b.firmware || 'connected' : b?.status === 'connecting' ? 'connecting…' : boardPort(ctx.nodeId) ? 'not connected' : 'choose a board'],
    ['modules', b?.modules ?? []],
    ['error', b?.error ?? ''],
  ])
}

export default defineNode({
  definition,
  executor,
  actions: {
    choose: async (nodeId) => {
      if (!(await chooseBoardPort(nodeId))) return 'No board chosen'
      // A new port: drop the old connection; the next frame connects to the new one.
      const s = conduytState.get(nodeId)
      if (s?.board) { void s.board.close(); s.board = null }
      return 'Board chosen: press Play to connect (or it connects now if playing)'
    },
  },
})
