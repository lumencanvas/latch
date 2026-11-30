import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, ensureSetup, sendFor, changedFor, shownError } from '../shared'

type Oled = {
  begin(w?: number, h?: number, addr?: number): Promise<void>
  clear(): Promise<void>
  text(x: number, y: number, size: number, s: string): Promise<void>
  show(): Promise<void>
}

const state = conduytNodeState<{ oled: Oled | null }>('conduyt-oled', (st, board) => {
  const o = st.extra.oled
  if (o) void board.run(async () => { await o.clear(); await o.show() }).catch(() => {})
})

/** The lines that fit: 6×8 px characters at `size`, cut to the screen. */
export function fitLines(text: string, width: number, height: number, size: number): string[] {
  const cols = Math.max(1, Math.floor(width / (6 * size)))
  const rows = Math.max(1, Math.floor(height / (8 * size)))
  return text.replace(/\r/g, '').split('\n').slice(0, rows).map((l) => l.slice(0, cols))
}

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
    { id: 'size', type: 'select', label: 'Text size', default: 1, props: { options: [1, 2, 3, 4] } },
    { id: 'width', type: 'number', label: 'Width', default: 128, props: { min: 32, max: 256, step: 1 } },
    { id: 'height', type: 'select', label: 'Height', default: 64, props: { options: [32, 64] } },
    { id: 'address', type: 'select', label: 'I2C address', default: 60, props: { options: [{ value: 60, label: '0x3C' }, { value: 61, label: '0x3D' }] } },
  ],
  tags: [...COMMON_TAGS, 'oled', 'ssd1306', 'display', 'screen', 'text', 'i2c', 'output'],
  info: {
    overview: "Writes text to a 128×64 (or 128×32) SSD1306 OLED on the board's I2C pins. Each new line in Text is a row; what doesn't fit is cut off. The screen is redrawn only when the text changes, and while one redraw is going out only the newest text waits.",
    tips: ['A Format node turns sensor values into a readout ("Temp: 21.5°").', 'Size 2 fits 10 characters by 4 rows on 128×64.', 'Cleared on Stop and delete.'],
    pairsWith: ['conduyt-board', 'format', 'conduyt-dht'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ oled: null }))
  if (board) {
    const w = Math.round(ctx.num('width', 128))
    const h = Number(ctx.controls.get('height')) || 64
    const addr = Number(ctx.controls.get('address')) || 60
    const ready = ensureSetup(st, board, `${w}:${h}:${addr}`, 'oled', async (d) => {
      const { ConduytOLED } = await import('conduyt-js/modules/oled')
      const o = new ConduytOLED(d) as Oled
      await o.begin(w, h, addr)
      st.extra.oled = o
    })
    const o = st.extra.oled
    if (ready && o) {
      const size = Math.max(1, Math.min(4, Math.round(Number(ctx.controls.get('size')) || 1)))
      const lines = fitLines(ctx.str('text', ''), w, h, size)
      if (changedFor(st, board, 'text', [size, lines])) {
        sendFor(st, board, 'text', async () => {
          await o.clear()
          for (let i = 0; i < lines.length; i++) if (lines[i]) await o.text(0, i * 8 * size, size, lines[i])
          await o.show()
        })
      }
    }
  }
  return new Map<string, unknown>([['error', shownError(st, board, ctx)]])
}

export default defineNode({ definition, executor })
