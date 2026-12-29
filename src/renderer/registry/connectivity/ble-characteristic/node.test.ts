/**
 * BLE Characteristic against a stand-in BleAdapter: pairing, connecting off the frame, reading,
 * writing and notifications. (tests/unit/registry/connectivity/connectivity-audit-fixes.test.ts
 * has the notified latch and the stale-read guard.)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Props = { read: boolean; write: boolean; notify: boolean; indicate: boolean }
interface FakeBle {
  config: Record<string, unknown>
  device: { id: string } | null
  connected: boolean
  status: string
  connects: number
  subscribes: string[]
  unsubscribes: string[]
  reads: string[]
  writes: Array<[string, unknown, string]>
  props: Record<string, Props>
  subscribeError: Error | null
  writeError: Error | null
  notify: ((value: unknown, raw: DataView) => void) | null
  finishRead: ((v: DataView) => void) | null
  disposed: boolean
}
const h = vi.hoisted(() => ({
  bles: [] as FakeBle[],
  paired: new Map<string, { id: string }>(),
  lookups: 0,
  /** Connects held open until released (a GATT connect takes 1–3 s). */
  slow: [] as Array<() => void>,
  holdConnects: false,
}))
vi.mock('@/services/connections/adapters/BleAdapter', async (orig) => ({
  ...(await orig<typeof import('@/services/connections/adapters/BleAdapter')>()),
  BleAdapter: class {
    static async getDeviceById(id: string) {
      h.lookups++
      return h.paired.get(id) ?? null
    }
    device: { id: string } | null = null
    connected = false
    status = 'disconnected'
    connects = 0
    subscribes: string[] = []
    unsubscribes: string[] = []
    reads: string[] = []
    writes: Array<[string, unknown, string]> = []
    props: Record<string, Props> = {
      '2a19': { read: true, write: false, notify: true, indicate: false },
      '2a06': { read: false, write: true, notify: false, indicate: false },
      '2a35': { read: false, write: false, notify: false, indicate: true },
    }
    subscribeError: Error | null = null
    writeError: Error | null = null
    notify: ((value: unknown, raw: DataView) => void) | null = null
    finishRead: ((v: DataView) => void) | null = null
    disposed = false
    constructor(
      _id: string,
      public config: Record<string, unknown>
    ) {
      h.bles.push(this as unknown as FakeBle)
    }
    setDevice(d: { id: string }) {
      this.device = d
    }
    getDeviceInfo() {
      return this.device ? { id: this.device.id } : null
    }
    isConnected() {
      return this.connected
    }
    canConnect() {
      return !this.connected
    }
    async connect() {
      this.connects++
      if (h.holdConnects) await new Promise<void>((r) => h.slow.push(r))
      this.connected = true
      this.status = 'connected'
    }
    async discoverServices() {
      return [{ uuid: '180f', name: 'Battery', characteristics: [] }]
    }
    getCharacteristicProperties(uuid: string) {
      return this.props[uuid] ?? null
    }
    async subscribeToNotifications(uuid: string, cb: (value: unknown, raw: DataView) => void) {
      this.subscribes.push(uuid)
      const p = this.props[uuid]
      if (p && !p.notify && !p.indicate)
        throw new Error(`Characteristic ${uuid} does not support notifications`)
      if (this.subscribeError) throw this.subscribeError
      this.notify = cb
    }
    async unsubscribeFromNotifications(uuid: string) {
      this.unsubscribes.push(uuid)
    }
    readCharacteristicRaw(uuid: string) {
      this.reads.push(uuid)
      return new Promise<DataView>((r) => (this.finishRead = r))
    }
    async writeCharacteristic(uuid: string, data: unknown, format: string) {
      if (this.writeError) throw this.writeError
      this.writes.push([uuid, data, format])
    }
    dispose() {
      this.disposed = true
    }
  },
}))

import spec from '@latch/engine-ts/nodes/connectivity/ble-characteristic'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its BleAdapter is a mock of its own, not the scripted network: the stories in node.vectors.ts
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

let now = 100_000
const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0))
}
const device = { id: 'dev-1' }
const frame = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, {
    nodeId: 'bc',
    controls: { enableNotifications: false, ...controls },
    inputs: { device, ...inputs },
  })
/** Connected, services found. */
async function connected(
  controls: Record<string, unknown> = {},
  inputs: Record<string, unknown> = {}
) {
  await frame(controls, inputs)
  await flush()
  return h.bles[h.bles.length - 1]
}
const bytes = (...b: number[]) => new DataView(new Uint8Array(b).buffer)

beforeEach(() => {
  resetNodeState()
  h.bles.length = 0
  h.paired.clear()
  h.lookups = 0
  h.slow.length = 0
  h.holdConnects = false
  now = 100_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true })
})
afterEach(() => {
  vi.restoreAllMocks()
  delete (navigator as unknown as Record<string, unknown>).bluetooth
})

describe('ble-characteristic (BLE Characteristic)', () => {
  it('says so without Web Bluetooth or a device; a paired device is looked for every 2 s', async () => {
    delete (navigator as unknown as Record<string, unknown>).bluetooth
    expect((await frame()).get('_status')).toBe('unsupported')
    Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true })
    expect((await runNode(spec, { nodeId: 'bc' })).get('_status')).toBe('no device')
    const pairedFrame = () =>
      runNode(spec, { nodeId: 'bc', controls: { deviceId: 'p-1', enableNotifications: false } })
    expect((await pairedFrame()).get('_status')).toBe('awaiting-pairing')
    await pairedFrame()
    expect(h.lookups).toBe(1)
    h.paired.set('p-1', { id: 'p-1' })
    now += 2000
    expect((await pairedFrame()).get('_status')).toBe('connecting')
    expect(h.bles[0].device).toEqual({ id: 'p-1' })
  })

  it('connects off the frame, once, and lists the services it found', async () => {
    h.holdConnects = true
    const first = await frame()
    expect(first.get('_status')).toBe('connecting')
    now += 2500 // a slow connect is not started again
    await frame()
    const ble = h.bles[0]
    expect([ble.connects, ble.config.serviceUUID, ble.config.autoReconnect]).toEqual([1, '', false])
    h.slow[0]()
    await flush()
    const out = await frame()
    expect([out.get('_status'), (out.get('_services') as Array<{ uuid: string }>)[0].uuid]).toEqual(
      ['connected', '180f']
    )
  })

  it('subscribes once and outputs each notification, Notified for one frame', async () => {
    const ble = await connected({ characteristicUUID: '2a19', enableNotifications: true })
    await frame({ characteristicUUID: '2a19', enableNotifications: true })
    await frame({ characteristicUUID: '2a19', enableNotifications: true })
    expect(ble.subscribes).toEqual(['2a19'])
    ble.notify!(null, bytes(87))
    const out = await frame({ characteristicUUID: '2a19', enableNotifications: true })
    expect([...(out.get('rawValue') as Uint8Array)]).toEqual([87])
    expect(out.get('notified')).toBe(true)
    expect(
      (await frame({ characteristicUUID: '2a19', enableNotifications: true })).get('notified')
    ).toBe(false)
  })

  it('does not try to subscribe to a characteristic that cannot notify', async () => {
    const c = { characteristicUUID: '2a06', enableNotifications: true }
    const ble = await connected(c)
    for (let i = 0; i < 3; i++) {
      now += 2000
      await frame(c)
    }
    expect(ble.subscribes).toEqual([])
    expect(console.warn).not.toHaveBeenCalled()
    now += 2000
    await frame({ characteristicUUID: '2a35', enableNotifications: true }) // indications count
    expect(ble.subscribes).toEqual(['2a35'])
  })

  it('says why notifications could not start, and tries again 2 s later', async () => {
    const c = { characteristicUUID: '2a19', enableNotifications: true }
    const ble = await connected(c, {})
    ble.subscribes.length = 0
    ble.subscribeError = new Error('GATT operation failed')
    now += 2000
    expect((await frame(c)).get('error')).toBe(
      "Couldn't start notifications: GATT operation failed"
    )
    await frame(c)
    ble.subscribeError = null
    now += 2000
    const ok = await frame(c)
    expect(ble.subscribes).toEqual(['2a19', '2a19'])
    expect(ok.get('error')).toBe(null)
  })

  it('a new characteristic lets go of the old one’s notifications, and Properties follow it', async () => {
    const on = { enableNotifications: true }
    const ble = await connected({ characteristicUUID: '2a19', ...on })
    expect((await frame({ characteristicUUID: '2a19', ...on })).get('properties')).toEqual(
      ble.props['2a19']
    )
    const out = await frame({ characteristicUUID: '2a06', ...on })
    expect(ble.unsubscribes).toEqual(['2a19'])
    expect(out.get('properties')).toEqual(ble.props['2a06'])
    expect((await frame({ characteristicUUID: '9999' })).get('properties')).toBe(null) // none known
  })

  it('reads on each press, one at a time, and keeps reading with Continuous', async () => {
    const c = { characteristicUUID: '2a19' }
    const ble = await connected(c, { read: 0 })
    await frame(c, { read: 1 })
    await frame(c, { read: 1 })
    expect(ble.reads).toEqual(['2a19'])
    ble.finishRead!(bytes(42))
    await flush()
    const out = await frame(c, { read: 0 })
    expect([...(out.get('rawValue') as Uint8Array)]).toEqual([42])
    await frame({ ...c, continuous: true })
    await frame({ ...c, continuous: true }) // still reading: not a second one
    ble.finishRead!(bytes(43))
    await flush()
    await frame({ ...c, continuous: true })
    expect(ble.reads).toEqual(['2a19', '2a19', '2a19'])
  })

  it('writes on each press in the chosen format, and says why a write failed', async () => {
    const c = { characteristicUUID: '2a06', dataFormat: 'uint8' }
    const ble = await connected(c, { writeTrigger: 0, write: 5 })
    await frame(c, { writeTrigger: 1, write: 5 })
    await frame(c, { writeTrigger: 1, write: 5 })
    expect(ble.writes).toEqual([['2a06', 5, 'uint8']])
    ble.writeError = new Error('Not permitted')
    await frame(c, { writeTrigger: 0, write: 6 })
    expect((await frame(c, { writeTrigger: 1, write: 6 })).get('error')).toBe('Not permitted')
  })

  it('another device replaces the adapter; Stop lets go of it', async () => {
    const first = await connected()
    await frame({}, { device: { id: 'dev-2' } })
    expect([first.disposed, h.bles.length, h.bles[1].device]).toEqual([true, 2, { id: 'dev-2' }])
    resetNodeState()
    expect(h.bles[1].disposed).toBe(true)
  })
})
