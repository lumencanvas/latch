/** EscPosPrinterAdapter against fake GATT: which service and protocol it picks, and cat flow control. */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { BleAdapter, type BleServiceInfo } from '@/services/connections/adapters/BleAdapter'
import { EscPosPrinterAdapter } from '@latch/engine-ts/services/connections/adapters/EscPosPrinterAdapter'
import { catPacket } from '@/services/ble/escpos/printerProtocols'

const full = (short: number) => `0000${short.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`
const props = (p: Partial<BleServiceInfo['characteristics'][number]['properties']>) => ({
  read: false, write: false, writeWithoutResponse: false, notify: false, indicate: false, broadcast: false, authenticatedSignedWrites: false, ...p,
})
const svc = (uuid: string, chars: Array<[string, Parameters<typeof props>[0]]>): BleServiceInfo => ({
  uuid, isPrimary: true, characteristics: chars.map(([u, p]) => ({ uuid: u, properties: props(p) })),
})

async function connectTo(name: string, services: BleServiceInfo[], transport?: 'auto' | 'nus', prefer?: 'phomemo') {
  const device = { id: 'd1', name, addEventListener: () => {}, removeEventListener: () => {}, gatt: {} } as unknown as BluetoothDevice
  vi.spyOn(BleAdapter, 'getDeviceById').mockResolvedValue(device)
  vi.spyOn(BleAdapter.prototype as unknown as { doConnect: () => Promise<void> }, 'doConnect').mockResolvedValue()
  vi.spyOn(BleAdapter.prototype, 'discoverServices').mockResolvedValue(services)
  let notify: ((v: unknown, raw: DataView) => void) | null = null
  vi.spyOn(BleAdapter.prototype, 'subscribeToNotifications').mockImplementation(async (_u, cb) => { notify = cb })
  const writes: Array<{ uuid: string; bytes: Uint8Array }> = []
  vi.spyOn(BleAdapter.prototype, 'writeCharacteristic').mockImplementation(async (uuid, data) => { writes.push({ uuid, bytes: (data as Uint8Array).slice() }) })
  const a = new EscPosPrinterAdapter('n1', { id: 'n1', name: 'P', protocol: 'ble', deviceId: 'd1', transport, prefer, paceMs: 0, autoConnect: false, autoReconnect: false, reconnectDelay: 0, maxReconnectAttempts: 0 })
  await a.connect()
  return { a, writes, notify: (bytes: Uint8Array) => notify?.(null, new DataView(bytes.buffer)) }
}

afterEach(() => vi.restoreAllMocks())

describe('EscPosPrinterAdapter: finding the printer', () => {
  it('a YHK on the cat service speaks YHK (its name decides), and writes to AE01', async () => {
    const { a } = await connectTo('YHK D346', [svc(full(0x1800), [[full(0x2a00), { read: true }]]), svc(full(0xae30), [[full(0xae01), { writeWithoutResponse: true }], [full(0xae02), { notify: true }]])])
    expect([a.ready, a.printerProtocol, a.transportLabel, a.name]).toEqual([true, 'yhk', 'Cat (AE30)', 'YHK D346'])
  })

  it('a GB01 is a cat printer; a T02 on FF00 is Phomemo; an X3 over Nordic UART is ESC/POS with density', async () => {
    expect((await connectTo('GB01', [svc(full(0xae30), [[full(0xae01), { write: true }]])])).a.printerProtocol).toBe('cat')
    vi.restoreAllMocks()
    expect((await connectTo('T02', [svc(full(0xff00), [[full(0xff01), { notify: true }], [full(0xff02), { write: true }]])])).a.printerProtocol).toBe('phomemo')
    vi.restoreAllMocks()
    const x3 = (await connectTo('X3', [svc('6e400001-b5a3-f393-e0a9-e50e24dcca9e', [['6e400002-b5a3-f393-e0a9-e50e24dcca9e', { write: true }]])])).a
    expect([x3.printerProtocol, x3.wantsDensity]).toEqual(['escpos', true])
  })

  it('an ORGBRO X3 prints over Nordic UART, not the FF00 status channel; LuckPrinter chosen by hand goes to FF00', async () => {
    const x3 = () => [svc(full(0xff00), [[full(0xff02), { write: true }], [full(0xff01), { notify: true }]]), svc('6e400001-b5a3-f393-e0a9-e50e24dcca9e', [['6e400002-b5a3-f393-e0a9-e50e24dcca9e', { write: true }]])]
    const a = (await connectTo('X3', x3())).a
    expect([a.transportLabel, a.printerProtocol, a.wantsDensity]).toEqual(['Nordic UART', 'escpos', true])
    vi.restoreAllMocks()
    expect((await connectTo('X3', x3(), 'auto', 'phomemo')).a.transportLabel).toBe('Phomemo (FF00)')
  })

  it('an MXW01 sends its picture to AE03 and its commands to AE01', async () => {
    const { a, writes } = await connectTo('MXW01', [svc(full(0xae30), [[full(0xae01), { writeWithoutResponse: true }], [full(0xae02), { notify: true }], [full(0xae03), { writeWithoutResponse: true }]])])
    expect(a.printerProtocol).toBe('mxw')
    await a.print([{ bytes: new Uint8Array([1]) }, { bytes: new Uint8Array(150), target: 'data' }, { bytes: new Uint8Array([2]) }])
    expect(writes.map((w) => [w.uuid.slice(4, 8), w.bytes.length])).toEqual([['ae01', 1], ['ae03', 100], ['ae03', 50], ['ae01', 1]])
  })

  it('falls back to any other service that takes writes, as ESC/POS, but never Generic Access', async () => {
    const { a } = await connectTo('Mystery', [svc(full(0x1800), [[full(0x2a00), { write: true }]]), svc(full(0xff80), [[full(0xff81), { write: true }]])])
    expect([a.transportLabel, a.printerProtocol]).toEqual(['Other service (ff80)', 'escpos'])
  })

  it('takes whatever on the service accepts writes when the usual characteristic is missing', async () => {
    const { a, writes } = await connectTo('MXW01', [svc(full(0xaf30), [[full(0xaf09), { writeWithoutResponse: true }]])])
    await a.print(new Uint8Array([1, 2, 3]))
    expect(writes.map((w) => w.uuid)).toEqual([full(0xaf09)])
  })

  it('says what services it saw when none is a printer’s', async () => {
    const device = { id: 'd1', name: 'Thing', addEventListener: () => {}, removeEventListener: () => {} } as unknown as BluetoothDevice
    vi.spyOn(BleAdapter, 'getDeviceById').mockResolvedValue(device)
    vi.spyOn(BleAdapter.prototype as unknown as { doConnect: () => Promise<void> }, 'doConnect').mockResolvedValue()
    vi.spyOn(BleAdapter.prototype, 'discoverServices').mockResolvedValue([svc(full(0x180f), [[full(0x2a19), { read: true }]])])
    const a = new EscPosPrinterAdapter('n2', { id: 'n2', name: 'P', protocol: 'ble', deviceId: 'd1', autoConnect: false, autoReconnect: false, reconnectDelay: 0, maxReconnectAttempts: 0 })
    await expect(a.connect()).rejects.toThrow(/No printer service found \(it shows: 180f\)/)
  })
})

describe('EscPosPrinterAdapter: printing', () => {
  it('writes each step in chunks of 100 and holds while a cat printer says pause', async () => {
    vi.useFakeTimers()
    try {
      const { a, writes, notify } = await connectTo('GB01', [svc(full(0xae30), [[full(0xae01), { write: true }], [full(0xae02), { notify: true }]])])
      notify(catPacket(0xae, [0x10])) // pause
      const done = a.print([{ bytes: new Uint8Array(250) }, { bytes: new Uint8Array(3), waitMs: 100 }])
      await vi.advanceTimersByTimeAsync(500)
      expect(writes).toHaveLength(0) // held
      notify(catPacket(0xae, [0x00])) // resume
      await vi.advanceTimersByTimeAsync(500)
      await done
      expect(writes.map((w) => w.bytes.length)).toEqual([100, 100, 50, 3])
      a.paceMs = 44 // Pace changes between prints, with no reconnect
      expect(a.paceMs).toBe(44)
    } finally {
      vi.useRealTimers()
    }
  })
})
