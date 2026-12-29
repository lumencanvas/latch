/**
 * Pairing again, and Stop: what a Bluetooth node says when the device it was paired with can't be
 * found (in Chrome without getDevices(), after every reload), and a Stop that disposes a connected
 * adapter without the state machine refusing its reset ("Invalid transition: disconnecting + RESET"),
 * and a connect that never answers.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'

vi.mock('@/services/connections/MessageBuffer', () => ({
  getMessageBufferManager: () => ({
    enqueue: vi.fn(() => 'msg-1'),
    flush: vi.fn(() => []),
    markSent: vi.fn(),
    markFailed: vi.fn(() => true),
    clear: vi.fn(),
    removeBuffer: vi.fn(),
    getStats: vi.fn(() => ({ queued: 0, oldest: null, estimatedBytes: 0, byPriority: {} })),
  }),
}))

import { BleAdapter } from '@/services/connections/adapters/BleAdapter'
import { EscPosPrinterAdapter } from '@latch/engine-ts/services/connections/adapters/EscPosPrinterAdapter'

const flush = () => new Promise((r) => setTimeout(r, 0))
const nav = navigator as Navigator & { bluetooth?: unknown }
const had = Object.getOwnPropertyDescriptor(nav, 'bluetooth')

function withBluetooth(bluetooth: unknown) {
  Object.defineProperty(nav, 'bluetooth', { value: bluetooth, configurable: true })
}

afterEach(() => {
  if (had) Object.defineProperty(nav, 'bluetooth', had)
  else delete (nav as { bluetooth?: unknown }).bluetooth
  vi.restoreAllMocks()
})

describe('a device paired before, not found now', () => {
  it('says a reload lost it, and how Chrome keeps it, where Chrome has no getDevices()', async () => {
    withBluetooth({ requestDevice: vi.fn() })
    const printer = new EscPosPrinterAdapter('p', { id: 'p', name: 'Printer', protocol: 'ble', deviceId: 'gone', autoConnect: false, autoReconnect: false, reconnectDelay: 1000, maxReconnectAttempts: 0 })
    await expect(printer.connect()).rejects.toThrow(/after a reload: press Pair device….*chrome:\/\/flags\/#enable-web-bluetooth-new-permissions-backend/)
    printer.dispose()
  })

  it('says only to pair it where the browser could have found it', () => {
    withBluetooth({ requestDevice: vi.fn(), getDevices: vi.fn(async () => []) })
    expect(BleAdapter.notPairedMessage('The Buzz')).toBe("The Buzz isn't paired — press Pair device… (or open \"Add Bluetooth Device\") and choose it")
  })
})

describe('Stop with a device connected', () => {
  it('disconnects, then resets, with no refused transition', async () => {
    const server = { connected: false, disconnect: vi.fn(() => { server.connected = false }), getPrimaryServices: vi.fn(async () => []) }
    const device = { id: 'd1', name: 'd1', gatt: { connect: vi.fn(async () => { server.connected = true; return server }) }, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as BluetoothDevice
    const adapter = new BleAdapter('b', { id: 'b', name: 'BLE', protocol: 'ble', autoConnect: false, autoReconnect: false, reconnectDelay: 1000, maxReconnectAttempts: 0, serviceUUID: '' })
    adapter.setDevice(device)
    await adapter.connect()
    expect(adapter.status).toBe('connected')

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    adapter.dispose()
    await flush()
    await flush()
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/Invalid transition/)
    expect(server.disconnect).toHaveBeenCalledTimes(1)
    expect((adapter as unknown as { stateMachine: { state: string } }).stateMachine.state).toBe('idle')
  })
})

describe('a connect the device never answers', () => {
  it('is given up, aborted and an error, so the node tries again', async () => {
    const timeout = BleAdapter.connectTimeoutMs
    BleAdapter.connectTimeoutMs = 30
    try {
      let abort: (e: Error) => void = () => {}
      // As Chrome has it: disconnect() rejects the pending connect.
      const gatt = {
        connected: false,
        connect: vi.fn(() => new Promise((_, reject) => { abort = reject })),
        disconnect: vi.fn(() => abort(new DOMException('Connection aborted', 'AbortError'))),
      }
      const device = { id: 'd2', name: 'GB01', gatt, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as BluetoothDevice
      const adapter = new BleAdapter('b', { id: 'b', name: 'BLE', protocol: 'ble', autoConnect: false, autoReconnect: false, reconnectDelay: 1000, maxReconnectAttempts: 0, serviceUUID: '' })
      adapter.setDevice(device)
      await expect(adapter.connect()).rejects.toThrow(/No answer from the device/)
      expect(gatt.disconnect).toHaveBeenCalledTimes(1)
      expect(adapter.canConnect()).toBe(true)
      adapter.dispose()
    } finally {
      BleAdapter.connectTimeoutMs = timeout
    }
  })
})
