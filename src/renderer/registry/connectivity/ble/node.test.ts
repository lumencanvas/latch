/** The all-in-one BLE node against a stand-in Web Bluetooth device. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/connectivity/ble'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its Web Bluetooth is a mock of its own, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

class FakeCharacteristic extends EventTarget {
  value: DataView | null = null
  written: number[][] = []
  failWrites = false
  startNotifications = vi.fn(async () => this)
  stopNotifications = vi.fn(async () => this)
  writeValue = vi.fn(async (data: BufferSource) => {
    if (this.failWrites) throw new Error('GATT operation not permitted')
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data)
    this.written.push([...bytes])
  })
  /** The device notifies a new value (`bytes` sit inside a bigger buffer, as they can). */
  notify(bytes: number[]) {
    const buf = new Uint8Array([0xee, 0xee, ...bytes, 0xee]).buffer
    this.value = new DataView(buf, 2, bytes.length)
    this.dispatchEvent(new Event('characteristicvaluechanged'))
  }
}
class FakeDevice extends EventTarget {
  name = 'Sensor Tag'
  characteristic = new FakeCharacteristic()
  missingCharacteristic = false
  server = {
    disconnect: vi.fn(),
    getPrimaryService: vi.fn(async () => ({
      getCharacteristic: async () => {
        if (this.missingCharacteristic) throw new Error('No Characteristics matching UUID found')
        return this.characteristic
      },
    })),
  }
  gatt = { connect: vi.fn(async () => this.server) }
  drop() {
    this.dispatchEvent(new Event('gattserverdisconnected'))
  }
}

let device: FakeDevice
let refuse: Error | null
const requestDevice = vi.fn(async () => {
  if (refuse) throw refuse
  return device
})
const UUIDS = { serviceUUID: 'heart_rate', characteristicUUID: 'heart_rate_measurement' }
const frame = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'ble1', controls: { ...UUIDS, ...controls }, inputs })
const on = (inputs: Record<string, unknown> = {}) => frame({ connect: true }, inputs)

beforeEach(() => {
  resetNodeState()
  device = new FakeDevice()
  refuse = null
  requestDevice.mockClear()
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice }, configurable: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  delete (navigator as { bluetooth?: unknown }).bluetooth
  vi.restoreAllMocks()
})

describe('ble (BLE)', () => {
  it('says so where there is no Web Bluetooth', async () => {
    delete (navigator as { bluetooth?: unknown }).bluetooth
    expect((await on()).get('error')).toBe('Web Bluetooth API not supported')
  })

  it('connects to a device with the service, and listens to the characteristic', async () => {
    expect((await frame()).get('connected')).toBe(false) // Connect off: nothing asked
    expect(requestDevice).not.toHaveBeenCalled()
    const out = await on()
    expect(requestDevice).toHaveBeenCalledWith({ filters: [{ services: ['heart_rate'] }] })
    expect([out.get('connected'), out.get('deviceName'), out.get('error')]).toEqual([
      true,
      'Sensor Tag',
      null,
    ])
    expect(device.characteristic.startNotifications).toHaveBeenCalled()
    await on()
    expect(requestDevice).toHaveBeenCalledTimes(1)
  })

  it('reads four or more bytes as a float, fewer as a byte, and both as text', async () => {
    await on()
    const f = new Uint8Array(new Float32Array([1.5]).buffer)
    device.characteristic.notify([...f, 0x21])
    let out = await on()
    expect(out.get('value')).toBe(1.5)
    expect([...(out.get('rawValue') as Uint8Array)]).toEqual([...f, 0x21]) // only its own bytes
    device.characteristic.notify([72, 105])
    out = await on()
    expect([out.get('value'), out.get('text')]).toEqual([72, 'Hi'])
  })

  it('asks once when the chooser is cancelled, and again after Connect is turned off and on', async () => {
    refuse = new Error('User cancelled the requestDevice() chooser.')
    const out = await on()
    expect([out.get('connected'), out.get('error')]).toEqual([
      false,
      'User cancelled the requestDevice() chooser.',
    ])
    await on()
    await on()
    expect(requestDevice).toHaveBeenCalledTimes(1)
    await frame({ connect: false })
    refuse = null
    expect((await on()).get('connected')).toBe(true)
    expect(requestDevice).toHaveBeenCalledTimes(2)
  })

  it('a dropped link reads disconnected, and waits for Connect to be turned off and on', async () => {
    await on()
    device.drop()
    const out = await on()
    expect([out.get('connected'), out.get('error')]).toEqual([false, 'Device disconnected'])
    expect(requestDevice).toHaveBeenCalledTimes(1)
  })

  it('turning Connect off stops listening and disconnects', async () => {
    await on()
    await frame({ connect: false })
    expect(device.server.disconnect).toHaveBeenCalled()
    device.characteristic.notify([9])
    const out = await frame({ connect: false })
    expect([out.get('connected'), out.get('value')]).toEqual([false, null])
  })

  it('says when the characteristic is not there, and stays connected', async () => {
    device.missingCharacteristic = true
    const out = await on()
    expect(out.get('connected')).toBe(true)
    expect(out.get('error')).toContain('No Characteristics matching UUID found')
  })

  it('sends text once per change; an empty value lets the same text go again', async () => {
    await on({ send: 'LED ON' })
    await on({ send: 'LED ON' })
    await on({ send: '' })
    await on({ send: 'LED ON' })
    expect(device.characteristic.written).toEqual([
      [...new TextEncoder().encode('LED ON')],
      [...new TextEncoder().encode('LED ON')],
    ])
  })

  it('sends bytes as they are, a number or a list of numbers as bytes, true and false as 1 and 0', async () => {
    const big = new Uint8Array([7, 1, 2, 3, 7])
    await on({ send: big.subarray(1, 4) })
    await on({ send: 0 })
    await on({ send: 300 })
    await on({ send: [10, 20, 30] })
    await on({ send: true })
    await on({ send: false })
    expect(device.characteristic.written).toEqual([[1, 2, 3], [0], [255], [10, 20, 30], [1], [0]])
  })

  it('a write that fails says why, and is not retried every frame', async () => {
    await on()
    device.characteristic.failWrites = true
    let out = new Map<string, unknown>()
    for (let f = 0; f < 5; f++) out = await on({ send: 'x' })
    expect(device.characteristic.writeValue).toHaveBeenCalledTimes(1)
    expect(out.get('error')).toBe('Write failed: GATT operation not permitted')
    device.characteristic.failWrites = false
    out = await on({ send: 'y' })
    expect(out.get('error')).toBe(null)
  })

  it('on Stop stops listening and disconnects', async () => {
    await on()
    resetNodeState()
    expect(device.server.disconnect).toHaveBeenCalled()
    expect(device.characteristic.stopNotifications).toHaveBeenCalled()
  })
})
