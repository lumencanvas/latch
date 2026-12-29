/** BLE Device against a stand-in adapter (BleAdapter has its own tests). */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  made: [] as Array<InstanceType<typeof FakeAdapterBase>>,
  failConnect: null as Error | null,
}))
// Declared in the hoisted scope so the mock factory can use it.
const FakeAdapterBase = vi.hoisted(
  () =>
    class {
      device: { id: string; name?: string } | null = null
      status = 'idle'
      listeners: Array<(s: { status: string; error?: string }) => void> = []
      connects = 0
      disconnects = 0
      disposed = false
      constructor(
        public nodeId: string,
        public config: Record<string, unknown>
      ) {}
      setDevice(d: { id: string }) {
        this.device = d
      }
      getDeviceInfo() {
        return this.device ? { id: this.device.id } : null
      }
      onStatusChange(cb: (s: { status: string; error?: string }) => void) {
        this.listeners.push(cb)
      }
      emit(status: string, error?: string) {
        this.status = status
        for (const cb of this.listeners) cb({ status, error })
      }
      canConnect() {
        return ['idle', 'disconnected', 'error'].includes(this.status) // as ConnectionStateMachine
      }
      async connect() {
        this.connects++
        this.emit('connecting')
        if (h.failConnect) {
          this.emit('error', h.failConnect.message)
          throw h.failConnect
        }
        this.emit('connected')
      }
      async disconnect() {
        this.disconnects++
        this.emit('disconnected')
      }
      async getServices() {
        return [
          {
            uuid: '0000180d-0000-1000-8000-00805f9b34fb',
            characteristics: [
              { uuid: '00002a37-0000-1000-8000-00805f9b34fb', properties: { notify: true } },
            ],
          },
        ]
      }
      dispose() {
        this.disposed = true
      }
    }
)
vi.mock('@/services/connections/adapters/BleAdapter', async (orig) => ({
  ...(await orig<typeof import('@/services/connections/adapters/BleAdapter')>()),
  BleAdapter: class extends FakeAdapterBase {
    constructor(nodeId: string, config: Record<string, unknown>) {
      super(nodeId, config)
      h.made.push(this)
    }
  },
}))

import spec from '@latch/engine-ts/nodes/connectivity/ble-device'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import { getCharacteristicName, getServiceName } from '@/services/ble/BleProfileRegistry'

// Its BleAdapter is a mock of its own, not the scripted network: the stories in node.vectors.ts
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const watch = { id: 'dev-1', name: 'HRM' }
const frame = (inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'bd', inputs: { device: watch, ...inputs }, controls })

beforeEach(() => {
  resetNodeState()
  h.made.length = 0
  h.failConnect = null
})

describe('ble-device (BLE Device)', () => {
  it('with no device wired, says so and makes nothing', async () => {
    const out = await frame({ device: null })
    expect([out.get('status'), out.get('connected'), out.get('deviceId')]).toEqual([
      'no device',
      false,
      '',
    ])
    expect(h.made).toHaveLength(0)
  })

  it('uses the device it is handed, and connects once per Connect press', async () => {
    let out = await frame()
    expect(h.made[0].device).toBe(watch) // no second chooser
    expect([out.get('deviceName'), out.get('deviceId'), out.get('status')]).toEqual([
      'HRM',
      'dev-1',
      'idle',
    ])
    await frame({ connect: 1 })
    out = await frame({ connect: 1 }) // held: not again
    expect(h.made[0].connects).toBe(1)
    expect([out.get('connected'), out.get('status'), out.get('error')]).toEqual([
      true,
      'connected',
      null,
    ])
  })

  it('lists the services and characteristics, by name', async () => {
    const out = await frame({ connect: 1 })
    const [c] = out.get('characteristics') as Array<Record<string, unknown>>
    expect(c).toMatchObject({
      uuid: '00002a37-0000-1000-8000-00805f9b34fb',
      name: getCharacteristicName('00002a37-0000-1000-8000-00805f9b34fb'),
      serviceUuid: '0000180d-0000-1000-8000-00805f9b34fb',
      serviceName: getServiceName('0000180d-0000-1000-8000-00805f9b34fb'),
      properties: { notify: true },
    })
    expect(c.name).toBe('Heart Rate Measurement')
    expect(out.get('services')).toHaveLength(1)
  })

  it('Auto Connect connects once, and a failure is not retried every frame', async () => {
    h.failConnect = new Error('GATT Server is disconnected.')
    let out = new Map<string, unknown>()
    for (let f = 0; f < 5; f++) out = await frame({}, { autoConnect: true })
    expect(h.made[0].connects).toBe(1)
    expect([out.get('status'), out.get('error'), out.get('connected')]).toEqual([
      'error',
      'GATT Server is disconnected.',
      false,
    ])
  })

  it('Disconnect disconnects and clears the services, and a Connect still held does not reconnect', async () => {
    await frame({ connect: 1 })
    const out = await frame({ connect: 1, disconnect: 1 })
    expect(h.made[0].disconnects).toBe(1)
    expect([out.get('connected'), out.get('status'), out.get('services')]).toEqual([
      false,
      'disconnected',
      [],
    ])
    await frame({ connect: 1, disconnect: 1 })
    expect(h.made[0].connects).toBe(1)
  })

  it('a dropped link reads disconnected', async () => {
    await frame({ connect: 1 })
    h.made[0].emit('disconnected')
    const out = await frame({ connect: 1 })
    expect([out.get('connected'), out.get('status')]).toEqual([false, 'disconnected'])
  })

  it('a different device replaces the adapter and starts over', async () => {
    await frame({ connect: 1 })
    const out = await frame({ device: { id: 'dev-2', name: 'Other' }, connect: 1 })
    expect(h.made[0].disposed).toBe(true)
    expect(h.made[1].device?.id).toBe('dev-2')
    expect([out.get('connected'), out.get('deviceName')]).toEqual([false, 'Other'])
  })

  it('on Stop frees the adapter', async () => {
    await frame({ connect: 1 })
    resetNodeState()
    expect(h.made[0].disposed).toBe(true)
  })
})
