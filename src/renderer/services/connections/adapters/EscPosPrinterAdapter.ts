/**
 * EscPosPrinterAdapter — BLE thermal printers, Thread C2 (named for ESC/POS, which came first).
 *
 * Extends {@link BleAdapter}: reuses the GATT/leak-safe plumbing and adds printer specifics —
 * gesture-free connect (the device was granted by the scan panel), finding the printer's data
 * service among the ones cheap printers use (cat AE30/AF30, Phomemo FF00, FFF0, ISSC, Nordic UART,
 * HM-10 FFE0, 18F0), the protocol it speaks (from that service and its name: a "YHK…" printer
 * speaks YHK, a "GB01" cat), and chunked, paced writes (a BLE printer drops bytes if you fire a
 * whole receipt at once) that wait while a cat printer asks to pause. The encodings are the pure
 * `services/ble/escpos/printerProtocols.ts`; this just transports them.
 */

import { BleAdapter, type BleServiceInfo } from './BleAdapter'
import type { BleConnectionConfig } from '../types'
import { normalizeUuid } from '@/services/ble/defineDeviceProfile'
import { catFlowControl, feedBytes, protocolFromName, type PrinterProtocol, type PrintStep } from '@/services/ble/escpos/printerProtocols'

export type PrinterTransport = 'auto' | 'cat' | 'phomemo' | 'fff0' | 'issc' | 'nus' | 'hm10' | 'x18f0'

interface TransportSpec {
  key: Exclude<PrinterTransport, 'auto'>
  label: string
  services: (string | number)[]
  write: (string | number)[]
  notify: (string | number)[]
  protocol: PrinterProtocol
  /** ESC/POS over this transport needs `DC2 n` density first (ORGBRO X3 prints blank without). */
  density?: boolean
}

const ISSC = '49535343-fe7d-4ae5-8fa9-9fafd205e455'
const NUS = '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
export { PRINTER_SERVICES } from '@/services/ble/escpos/printerProtocols'

/** In the order they're tried: the vendor-specific services first, generic serial bridges last. */
export const PRINTER_TRANSPORTS: TransportSpec[] = [
  { key: 'cat', label: 'Cat (AE30)', services: [0xae30, 0xaf30], write: [0xae01, 0xaf01], notify: [0xae02, 0xaf02], protocol: 'cat' },
  { key: 'phomemo', label: 'Phomemo (FF00)', services: [0xff00], write: [0xff02], notify: [0xff03, 0xff01], protocol: 'phomemo' },
  { key: 'fff0', label: 'ESC/POS (FFF0)', services: [0xfff0], write: [0xfff2], notify: [0xfff1], protocol: 'escpos', density: true },
  { key: 'x18f0', label: 'ESC/POS (18F0)', services: [0x18f0], write: [0x2af1], notify: [0x2af0], protocol: 'escpos' },
  { key: 'issc', label: 'BLE serial (ISSC)', services: [ISSC], write: ['49535343-8841-43f4-a8d4-ecbe34729bb3'], notify: ['49535343-1e4d-4bd9-ba61-23c647249616'], protocol: 'escpos' },
  { key: 'nus', label: 'Nordic UART', services: [NUS], write: ['6e400002-b5a3-f393-e0a9-e50e24dcca9e'], notify: ['6e400003-b5a3-f393-e0a9-e50e24dcca9e'], protocol: 'escpos', density: true },
  { key: 'hm10', label: 'BLE serial (HM-10)', services: [0xffe0], write: [0xffe1], notify: [0xffe1], protocol: 'escpos' },
]

const CHUNK = 100 // BLE write chunk (bytes)
/** Longest a cat printer may hold a print paused before it's given up on. */
const MAX_PAUSE_MS = 16_000

export interface PrinterConnectionConfig extends Omit<BleConnectionConfig, 'serviceUUID'> {
  serviceUUID?: string
  /** Stable id of the granted device (resolved gesture-free via getDevices()). */
  deviceId: string
  /** Which service to print over; 'auto' tries them in order. */
  transport?: PrinterTransport
  /** Delay after each chunk (ms): slower is steadier when the bottom of a print breaks up. */
  paceMs?: number
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const same = (a: string, b: string | number) => normalizeUuid(a) === normalizeUuid(b)

export class EscPosPrinterAdapter extends BleAdapter {
  private readonly printerConfig: PrinterConnectionConfig
  private writeCharUuid: string | null = null
  private transportSpec: TransportSpec | null = null
  private deviceName = ''
  private paused = false
  private printing = false

  constructor(connectionId: string, config: PrinterConnectionConfig) {
    // No fixed serviceUUID: discover all (allow-list-bounded) so 'auto' can pick a transport.
    super(connectionId, { ...config, serviceUUID: '' })
    this.printerConfig = config
  }

  /** True once a printable write characteristic has been resolved. */
  get ready(): boolean {
    return this.status === 'connected' && this.writeCharUuid !== null
  }

  /** True while a print job is streaming (chunked writes in flight). */
  get isPrinting(): boolean {
    return this.printing
  }

  /** The printer's advertised name ("YHK D346", "GB01"…), once connected. */
  get name(): string {
    return this.deviceName
  }

  /** The service it prints over, for the status line. */
  get transportLabel(): string {
    return this.transportSpec?.label ?? ''
  }

  /** The protocol it speaks: its name decides first (YHK, cat names), then its service. */
  get printerProtocol(): PrinterProtocol {
    return protocolFromName(this.deviceName) ?? this.transportSpec?.protocol ?? 'escpos'
  }

  /** ESC/POS over this transport needs `DC2 n` density first. */
  get wantsDensity(): boolean {
    return !!this.transportSpec?.density
  }

  /** Connected over Phomemo's own service (FF00). */
  get isPhomemo(): boolean {
    return this.transportSpec?.key === 'phomemo'
  }

  protected override async doConnect(): Promise<void> {
    const device = await BleAdapter.getDeviceById(this.printerConfig.deviceId)
    if (this._disposed) return
    if (!device) {
      throw new Error('Printer not paired — open "Add Bluetooth Device" and connect it')
    }
    this.deviceName = device.name ?? ''
    this.setDevice(device)
    await super.doConnect() // GATT connect (no serviceUUID → no auto-discover)
    if (this._disposed) return
    const services = await this.discoverServices() // enumerate all (bounded by optionalServices)
    const found = this.resolveTransport(services)
    if (!found) {
      const seen = services.map((s) => s.uuid.slice(4, 8)).join(', ') || 'none'
      throw new Error(`No printer service found (it shows: ${seen}). Pair it again from "Add Bluetooth Device" so LATCH may use its services`)
    }
    this.transportSpec = found.spec
    this.writeCharUuid = found.write
    this.paused = false
    if (found.notify) {
      try {
        await this.subscribeToNotifications(found.notify, (_v, raw) => {
          const p = catFlowControl(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength))
          if (p !== null) this.paused = p
        })
      } catch { /* not needed to print */ }
    }
  }

  /** The configured transport, or the first one the printer has; then its write and notify. */
  private resolveTransport(services: BleServiceInfo[]): { spec: TransportSpec; write: string; notify: string | null } | null {
    const pref = this.printerConfig.transport ?? 'auto'
    const order = pref === 'auto' ? PRINTER_TRANSPORTS : PRINTER_TRANSPORTS.filter((t) => t.key === pref)
    const writable = (c: BleServiceInfo['characteristics'][number]) => c.properties.write || c.properties.writeWithoutResponse
    for (const spec of order) {
      const svc = services.find((s) => spec.services.some((u) => same(s.uuid, u)))
      if (!svc) continue
      // The usual characteristic, or whatever on that service takes writes (ids vary on some units).
      const w = svc.characteristics.find((c) => writable(c) && spec.write.some((u) => same(c.uuid, u))) ?? svc.characteristics.find(writable)
      if (!w) continue
      const n = svc.characteristics.find((c) => (c.properties.notify || c.properties.indicate) && spec.notify.some((u) => same(c.uuid, u)))
        ?? svc.characteristics.find((c) => c.properties.notify || c.properties.indicate)
      return { spec, write: w.uuid, notify: n?.uuid ?? null }
    }
    return null
  }

  /**
   * Print a job: steps of bytes, each written in paced chunks, then its pause. Writes wait while a
   * cat printer has asked to pause. Concurrent calls are rejected; a disconnect mid-print aborts.
   */
  async print(job: Uint8Array | PrintStep[]): Promise<void> {
    if (!this.ready) throw new Error('Printer not ready')
    if (this.printing) throw new Error('A print is already in progress')
    const steps = job instanceof Uint8Array ? [{ bytes: job }] : job
    const pace = Math.max(0, this.printerConfig.paceMs ?? 28)
    this.printing = true
    try {
      for (const step of steps) {
        for (let i = 0; i < step.bytes.length; i += CHUNK) {
          for (let waited = 0; this.paused && waited < MAX_PAUSE_MS; waited += 20) await sleep(20)
          if (this._disposed || this.status !== 'connected') throw new Error('Printer disconnected mid-print')
          await this.writeCharacteristic(this.writeCharUuid!, step.bytes.subarray(i, i + CHUNK), 'raw')
          await sleep(pace)
        }
        if (step.waitMs) await sleep(step.waitMs)
      }
    } finally {
      this.printing = false
    }
  }

  /** Advance the paper by `lines` text lines, in the printer's language. Rejected mid-print — a
   *  feed queued between two paced raster chunks would shift every following byte. */
  async feed(lines: number, protocol: PrinterProtocol = this.printerProtocol): Promise<void> {
    if (!this.ready) throw new Error('Printer not ready')
    if (this.printing) throw new Error('A print is already in progress')
    await this.writeCharacteristic(this.writeCharUuid!, feedBytes(protocol, lines), 'raw')
  }
}
