import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS, attach, conduytNodeState, ensureSetup, sendFor, shownError } from '../shared'
import { readDht } from '@/services/hardware/conduyt'

type Dht = { begin(pin: number, type?: 11 | 22): Promise<void>; read(): Promise<{ temperature: number; humidity: number }> }

const state = conduytNodeState<{ dht: Dht | null; lastRead: number; temperature: number | null; humidity: number | null }>('conduyt-dht')

/** DHT sensors give a new reading at most every 2 s (DHT11: 1 s). */
const READ_EVERY_MS = 2000

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-dht',
  name: 'DHT Sensor',
  description: "Reads temperature and humidity from a DHT11 or DHT22, through the board firmware's DHT module.",
  icon: 'thermometer',
  inputs: [BOARD_INPUT],
  outputs: [
    { id: 'temperature', type: 'number', label: 'Temperature (°C)' },
    { id: 'fahrenheit', type: 'number', label: 'Temperature (°F)' },
    { id: 'humidity', type: 'number', label: 'Humidity (%)' },
    { id: 'ready', type: 'boolean', label: 'Ready', description: 'A reading has arrived' },
    ERROR_OUTPUT,
  ],
  controls: [
    { id: 'pin', type: 'number', label: 'Pin', default: 2, props: { min: 0, max: 99, step: 1 } },
    { id: 'type', type: 'select', label: 'Sensor', default: 22, props: { options: [{ value: 22, label: 'DHT22 / AM2302' }, { value: 11, label: 'DHT11' }] } },
  ],
  tags: [...COMMON_TAGS, 'dht', 'dht22', 'dht11', 'temperature', 'humidity', 'weather', 'sensor', 'input'],
  info: {
    overview: "Reads a DHT temperature and humidity sensor on a CONDUYT board every 2 seconds (as often as these sensors allow). Outputs hold the last reading in between.",
    tips: ['Into OLED Text through a Format node for a little weather station.', 'Humidity into Map Range drives visuals that react to breath (breathe on the sensor).'],
    pairsWith: ['conduyt-board', 'conduyt-oled', 'format', 'map-range'],
  },
}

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

export default defineNode({ definition, executor })
