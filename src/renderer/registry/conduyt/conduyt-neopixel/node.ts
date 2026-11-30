import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { toColors } from '@/services/hardware/conduyt'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, ensureSetup, sendFor, changedFor, shownError } from '../shared'

type Strip = {
  begin(pin: number, count: number): Promise<void>
  setPixel(i: number, r: number, g: number, b: number): Promise<void>
  fill(r: number, g: number, b: number): Promise<void>
  show(): Promise<void>
  setBrightness(b: number): Promise<void>
}

const state = conduytNodeState<{ strip: Strip | null; level: number }>('conduyt-neopixel', (st, board) => {
  const s = st.extra.strip
  if (s) void board.run(async () => { await s.fill(0, 0, 0); await s.show() }).catch(() => {})
})

/** One colour per pixel: a single colour fills the strip, a short list repeats its last colour. */
export function stripColors(value: unknown, count: number): Array<[number, number, number]> {
  const list = toColors(value)
  if (list.length === 0) return Array.from({ length: count }, () => [0, 0, 0])
  return Array.from({ length: count }, (_, i) => list[Math.min(i, list.length - 1)])
}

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

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ strip: null, level: -1 }))
  if (board) {
    const pin = Math.max(0, Math.round(ctx.num('pin', 6)))
    const count = Math.max(1, Math.min(512, Math.round(ctx.num('count', 8))))
    const ready = ensureSetup(st, board, `${pin}:${count}`, 'neopixel', async (d) => {
      const { ConduytNeoPixel } = await import('conduyt-js/modules/neopixel')
      const s = new ConduytNeoPixel(d) as Strip
      await s.begin(pin, count)
      st.extra.strip = s
      st.extra.level = -1 // a new strip: send its brightness again
    })
    const s = st.extra.strip
    if (ready && s) {
      const level = Math.round(Math.max(0, Math.min(1, ctx.num('brightness', 0.3))) * 255)
      const colors = stripColors(ctx.inputs.get('colors') ?? ctx.controls.get('colors'), count)
      // One command for both: the firmware's setBrightness rescales the stored pixels (from 0 they
      // stay black), so the colours must always be sent after it, never queued ahead of it.
      if (changedFor(st, board, 'px', [level, colors])) {
        sendFor(st, board, 'px', async () => {
          if (st.extra.level !== level) {
            await s.setBrightness(level)
            st.extra.level = level
          }
          const [r, g, b] = colors[0]
          if (colors.every((c) => c[0] === r && c[1] === g && c[2] === b)) await s.fill(r, g, b)
          else for (let i = 0; i < colors.length; i++) await s.setPixel(i, ...colors[i])
          await s.show()
        })
      }
    }
  }
  return new Map<string, unknown>([['error', shownError(st, board, ctx)]])
}

export default defineNode({ definition, executor })
