import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import {
  attach,
  conduytNodeState,
  ensureSetup,
  sendFor,
  changedFor,
  shownError,
} from '@/registry/conduyt/shared'
import declaration from '@/registry/conduyt/conduyt-oled/node'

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

export default defineNode({ ...declaration, executor })
