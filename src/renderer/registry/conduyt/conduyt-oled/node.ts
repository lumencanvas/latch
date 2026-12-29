import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS } from '../shared'

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-oled',
  name: 'OLED Text',
  description: "Shows text on a small SSD1306 OLED screen, through the board firmware's OLED module.",
  icon: 'monitor',
  inputs: [BOARD_INPUT, { id: 'text', type: 'string', label: 'Text', description: 'New lines start new rows; numbers work too' }],
  outputs: [ERROR_OUTPUT],
  controls: [
    { id: 'text', type: 'text', label: 'Text', default: 'Hello from LATCH' },
    { id: 'size', type: 'select', label: 'Text Size', default: 1, props: { options: [1, 2, 3, 4] } },
    { id: 'width', type: 'number', label: 'Width', default: 128, props: { min: 32, max: 256, step: 1 } },
    { id: 'height', type: 'select', label: 'Height', default: 64, props: { options: [32, 64] } },
    { id: 'address', type: 'select', label: 'I2C Address', default: 60, props: { options: [{ value: 60, label: '0x3C' }, { value: 61, label: '0x3D' }] } },
  ],
  tags: [...COMMON_TAGS, 'oled', 'ssd1306', 'display', 'screen', 'text', 'i2c', 'output'],
  info: {
    overview: "Writes text to a 128×64 (or 128×32) SSD1306 OLED on the board's I2C pins. Each new line in Text is a row; what doesn't fit is cut off. The screen is redrawn only when the text changes, and while one redraw is going out only the newest text waits.",
    tips: ['A Format node turns sensor values into a readout ("Temp: 21.5°").', 'Size 2 fits 10 characters by 4 rows on 128×64.', 'Cleared on Stop and delete.'],
    pairsWith: ['conduyt-board', 'format', 'conduyt-dht'],
  },
}

export default defineNode({ definition })
