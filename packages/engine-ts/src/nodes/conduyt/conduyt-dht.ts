import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { attach, conduytNodeState, ensureSetup, sendFor, shownError } from '@/registry/conduyt/shared'
import { readDht } from '@/services/hardware/conduyt'
import declaration from '@/registry/conduyt/conduyt-dht/node'

type Dht = { begin(pin: number, type?: 11 | 22): Promise<void>; read(): Promise<{ temperature: number; humidity: number }> }

const state = conduytNodeState<{ dht: Dht | null; lastRead: number; temperature: number | null; humidity: number | null }>('conduyt-dht')

/** DHT sensors give a new reading at most every 2 s (DHT11: 1 s). */
const READ_EVERY_MS = 2000

const executor = (ctx: ExecutionContext) => {
  const { st, board } = attach(ctx, state, () => ({ dht: null, lastRead: -Infinity, temperature: null, humidity: null }))
  if (board) {
    const pin = Math.max(0, Math.round(ctx.num('pin', 2)))
    const type = Number(ctx.controls.get('type')) === 11 ? 11 : 22
    const ready = ensureSetup(st, board, `${pin}:${type}`, 'dht', async (d) => {
      const { ConduytDHT } = await import('conduyt-js/modules/dht')
      const s = new ConduytDHT(d) as Dht
      await s.begin(pin, type)
      st.extra.dht = s
    })
    const s = st.extra.dht
    const now = performance.now()
    if (ready && s && now - st.extra.lastRead >= READ_EVERY_MS) {
      st.extra.lastRead = now
      // Not s.read(): the SDK decodes the firmware's reply from the wrong byte (see readDht).
      sendFor(st, board, 'read', async (d) => {
        const r = await readDht(d)
        if (!r) throw new Error('the board sent no reading')
        st.extra.temperature = r.temperature
        st.extra.humidity = r.humidity
      })
    }
  }
  const t = st.extra.temperature
  return new Map<string, unknown>([
    ['temperature', t ?? 0],
    ['fahrenheit', t === null ? 0 : t * 9 / 5 + 32],
    ['humidity', st.extra.humidity ?? 0],
    ['ready', t !== null],
    ['error', shownError(st, board, ctx)],
  ])
}

export default defineNode({ ...declaration, executor })
