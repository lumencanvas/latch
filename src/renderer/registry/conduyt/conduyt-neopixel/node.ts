import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS } from '../shared'

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-neopixel',
  name: 'NeoPixel',
  description: "Colours a NeoPixel (WS2812) strip or ring, through the board firmware's NeoPixel module.",
  icon: 'lightbulb',
  inputs: [
    BOARD_INPUT,
    { id: 'colors', type: 'any', label: 'Colors', description: 'One colour for the whole strip, or a list (one per pixel): "#ff8000", [255,128,0] or 0–1 values' },
    { id: 'brightness', type: 'number', label: 'Brightness', description: '0–1' },
  ],
  outputs: [ERROR_OUTPUT],
  controls: [
    { id: 'pin', type: 'number', label: 'Pin', default: 6, props: { min: 0, max: 99, step: 1 } },
    { id: 'count', type: 'number', label: 'Pixels', default: 8, props: { min: 1, max: 512, step: 1 } },
    { id: 'colors', type: 'color', label: 'Color', default: '#ff3df0' },
    { id: 'brightness', type: 'slider', label: 'Brightness', default: 0.3, props: { min: 0, max: 1, step: 0.01 } },
  ],
  tags: [...COMMON_TAGS, 'neopixel', 'ws2812', 'led strip', 'rgb', 'pixels', 'ring', 'output'],
  info: {
    overview: "Sets the colours of a NeoPixel strip on a CONDUYT board. Give one colour for all of it or a list with one per pixel. A strip update is many commands, so while one is being sent only the newest waits: the strip follows fast changes without lagging behind. The firmware's module drives one strip per board.",
    tips: ['Keep Brightness low on USB power: a full white strip draws more than a USB port gives.', 'A gradient or the audio spectrum as a list makes a VU meter.', 'Turned black on Stop and delete.'],
    pairsWith: ['conduyt-board', 'color-ramp', 'audio-analyzer', 'lfo'],
  },
}

export default defineNode({ definition })
