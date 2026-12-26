/**
 * A scripted Web Bluetooth (`navigator.bluetooth`) for recording the BLE nodes: devices in range
 * with their GATT trees, the chooser picking one or being cancelled, calls failing, notifications
 * and dropped links between frames.
 *
 * Every promise the page gets from Web Bluetooth is logged with how it settled
 * (`['bleConnect', id, { ok: … } | { error: [name, message] }]`), so the native replay answers each
 * call with what the browser answered and checks the call itself was the same. Nothing about GATT
 * needs simulating natively. Notifications and drops are logged as they happen (`bleNotify`,
 * `bleDrop`, in a frame's `before`).
 *
 * With a latency (`{ bleLatency: ms }`), a GATT operation settles that long after it is asked, as
 * on a real link: logged when asked with the number of its answer (`[…call, { later: n }]`), and
 * its outcome, decided when it lands, as `['bleAnswer', n, { ok } | { error }]` in the frame it
 * lands in, ahead of whatever that answer sets going.
 *
 * Names resolve as Chrome's `BluetoothUUID` does (native/crates/latch-net/src/ble/gatt_names.txt):
 * a lowercase 128-bit UUID as is, a number as a 16-bit alias, a standard name from the table, else
 * a TypeError.
 */
import gattNames from '../../native/crates/latch-net/src/ble/gatt_names.txt?raw'

export type BleOp = 'request' | 'connect' | 'service' | 'services' | 'characteristic' | 'characteristics' | 'read' | 'write' | 'notify'

export interface BleCharacteristicScript {
  uuid: string
  /** Its GATT properties: read, write, writeWithoutResponse, notify, indicate, … */
  properties: string[]
  /** What a read gives. */
  value?: number[]
}

export interface BleDeviceScript {
  id: string
  name?: string
  services: Array<{ uuid: string; characteristics: BleCharacteristicScript[] }>
  /** Granted on an earlier visit: `getDevices()` lists it before any chooser. */
  granted?: boolean
}

type Call = [string, ...unknown[]]
type Kind = 'Service' | 'Characteristic' | 'Descriptor'

const TABLES = ((): Record<Kind, Map<string, number>> => {
  const out: Record<Kind, Map<string, number>> = { Service: new Map(), Characteristic: new Map(), Descriptor: new Map() }
  let at: Kind | null = null
  for (const line of gattNames.split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    if (t === '[services]') at = 'Service'
    else if (t === '[characteristics]') at = 'Characteristic'
    else if (t === '[descriptors]') at = 'Descriptor'
    else if (at) {
      const [name, alias] = t.split(' ')
      out[at].set(name, parseInt(alias, 16))
    }
  }
  return out
})()

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const URLS: Record<Kind, string> = {
  Service: "https://www.bluetooth.com/specifications/gatt/services e.g. 'alert_notification'.",
  Characteristic: "https://www.bluetooth.com/specifications/gatt/characteristics e.g. 'aerobic_heart_rate_lower_limit'.",
  Descriptor: "https://www.bluetooth.com/specifications/gatt/descriptors e.g. 'gatt.characteristic_presentation_format'.",
}

export const canonicalUuid = (alias: number): string => `${(alias >>> 0).toString(16).padStart(8, '0')}-0000-1000-8000-00805f9b34fb`

/** `BluetoothUUID.getService` / `getCharacteristic`: the UUID, or the TypeError Chrome throws. */
export function resolveUuid(kind: Kind, name: unknown): string {
  if (typeof name === 'number') return canonicalUuid(name)
  const s = String(name)
  if (UUID.test(s)) return s
  const alias = TABLES[kind].get(s)
  if (alias !== undefined) return canonicalUuid(alias)
  throw new TypeError(
    `Invalid ${kind} name: '${s}'. It must be a valid UUID alias (e.g. 0x1234), UUID (lowercase hex characters e.g. '00001234-0000-1000-8000-00805f9b34fb'), or recognized standard name from ${URLS[kind]}`,
  )
}

function domError(name: string, message: string): Error {
  const e = new Error(message)
  e.name = name
  return e
}

const bytesOf = (v: BufferSource): number[] =>
  v instanceof ArrayBuffer ? [...new Uint8Array(v)] : [...new Uint8Array(v.buffer, v.byteOffset, v.byteLength)]

type Listener = (e: Event) => void

class Listeners {
  private map = new Map<string, Listener[]>()
  addEventListener(type: string, fn: Listener): void {
    const list = this.map.get(type) ?? []
    if (!list.includes(fn)) list.push(fn)
    this.map.set(type, list)
  }
  removeEventListener(type: string, fn: Listener): void {
    this.map.set(type, (this.map.get(type) ?? []).filter((f) => f !== fn))
  }
  protected dispatch(type: string): void {
    const event = { type, target: this } as unknown as Event
    for (const fn of [...(this.map.get(type) ?? [])]) {
      try {
        fn(event)
      } catch {
        // The browser reports a listener's exception and goes on to the next listener.
      }
    }
  }
}

export class FakeBluetooth {
  private devices = new Map<string, FakeDevice>()
  /** The device the next chooser picks (null: cancelled). */
  pick: string | null = null
  private fails = new Map<BleOp, [string, string]>()
  /** How long a GATT operation takes to settle (null: at once). The chooser and getDevices() don't wait. */
  latency: number | null = null
  /** Late answers so far: each one's number. */
  private late = 0

  constructor(readonly log: (call: Call) => void) {}

  reset(): void {
    this.devices.clear()
    this.pick = null
    this.fails.clear()
    this.latency = null
    this.late = 0
  }

  /** A device in range (scripted again: its GATT tree replaced, its link kept). */
  script(d: BleDeviceScript): void {
    const cur = this.devices.get(d.id)
    if (cur) cur.update(d)
    else this.devices.set(d.id, new FakeDevice(this, d))
  }

  /** Calls of `op` fail with this error from now on (null: they work again). */
  fail(op: BleOp, error: [string, string] | null): void {
    if (error) this.fails.set(op, error)
    else this.fails.delete(op)
  }

  device(id: string): FakeDevice {
    const d = this.devices.get(id)
    if (!d) throw new Error(`story: no BLE device ${id}`)
    return d
  }

  /** A promise from Web Bluetooth: logged with how it settled, or with when it will. */
  call<T>(op: BleOp, call: Call, run: () => T, shown: (t: T) => unknown = () => null): Promise<T> {
    if (this.latency === null || op === 'request') return this.settle(op, call, run, shown)
    const n = this.late++
    this.log([...call, { later: n }])
    // Settled in the timer itself (`settle` logs before its first await), so every answer landing
    // before a frame is logged ahead of what any of them sets going.
    return new Promise<T>((resolve, reject) => {
      setTimeout(() => this.settle(op, ['bleAnswer', n], run, shown).then(resolve, reject), this.latency ?? 0)
    })
  }

  /** Decide how `call` settles, now, and log it. */
  private async settle<T>(op: BleOp, call: Call, run: () => T, shown: (t: T) => unknown): Promise<T> {
    const failure = this.fails.get(op)
    try {
      if (failure) throw domError(failure[0], failure[1])
      const r = run()
      this.log([...call, { ok: shown(r) }])
      return r
    } catch (e) {
      const err = e as Error
      this.log([...call, { error: [err.name, err.message] }])
      throw e
    }
  }

  /** What `navigator.bluetooth` is while the fake is installed. */
  readonly api = {
    requestDevice: (options: { filters?: BluetoothLEScanFilter[]; optionalServices?: BluetoothServiceUUID[]; acceptAllDevices?: boolean }) =>
      this.call('request', ['bleRequest', JSON.parse(JSON.stringify(options ?? null))], () => {
        // The browser checks the options' UUIDs before showing the chooser.
        for (const f of options?.filters ?? []) for (const s of f.services ?? []) resolveUuid('Service', s)
        for (const s of options?.optionalServices ?? []) resolveUuid('Service', s)
        if (this.pick === null) throw domError('NotFoundError', 'User cancelled the requestDevice() chooser.')
        const d = this.device(this.pick)
        d.granted = true
        return d
      }, (d) => ({ id: d.id, name: d.name ?? null })),
    getDevices: () =>
      this.call('request', ['bleGetDevices'], () => [...this.devices.values()].filter((d) => d.granted), (ds) => ds.map((d) => ({ id: d.id, name: d.name ?? null }))),
  }

  /** A notification from `char` of device `id` (delivered only while notifications are on). */
  notify(id: string, char: string, bytes: number[]): void {
    this.device(id).notify(char, bytes)
  }

  /** The link to device `id` drops (out of range, switched off). */
  drop(id: string): void {
    this.device(id).gatt.drop()
  }
}

export class FakeDevice extends Listeners {
  readonly id: string
  name: string | undefined
  granted = false
  readonly gatt: FakeServer
  services: FakeService[] = []

  constructor(readonly bt: FakeBluetooth, d: BleDeviceScript) {
    super()
    this.id = d.id
    this.gatt = new FakeServer(this)
    // Recorded as the handle a native runtime passes down a wire: which device, by id.
    Object.defineProperty(this, Symbol.for('latch.handle'), { value: `ble-device#${d.id}` })
    this.granted = d.granted ?? false
    this.update(d)
  }

  update(d: BleDeviceScript): void {
    this.name = d.name
    this.services = d.services.map((s) => new FakeService(this, s.uuid, s.characteristics))
  }

  notify(char: string, bytes: number[]): void {
    for (const s of this.services) for (const c of s.chars) if (c.uuid === char && c.notifying) c.changed(bytes)
  }

  fire(type: string): void {
    this.dispatch(type)
  }

  async forget(): Promise<void> {
    return this.bt.call('request', ['bleForget', this.id], () => {
      this.granted = false
    })
  }
}

class FakeServer {
  connected = false
  constructor(readonly device: FakeDevice) {}

  connect(): Promise<FakeServer> {
    return this.device.bt.call('connect', ['bleConnect', this.device.id], () => {
      this.connected = true
      return this
    })
  }

  disconnect(): void {
    this.device.bt.log(['bleDisconnect', this.device.id])
    if (!this.connected) return
    this.connected = false
    for (const s of this.device.services) for (const c of s.chars) c.notifying = false
    this.device.fire('gattserverdisconnected')
  }

  drop(): void {
    if (!this.connected) return
    this.connected = false
    for (const s of this.device.services) for (const c of s.chars) c.notifying = false
    this.device.fire('gattserverdisconnected')
  }

  private live(): void {
    if (!this.connected) throw domError('NetworkError', 'GATT Server is disconnected. Cannot retrieve services. (Re)connect first with `device.gatt.connect`.')
  }

  getPrimaryService(name: BluetoothServiceUUID): Promise<FakeService> {
    return this.device.bt.call('service', ['bleService', this.device.id, name], () => {
      const uuid = resolveUuid('Service', name)
      this.live()
      const s = this.device.services.find((x) => x.uuid === uuid)
      if (!s) throw domError('NotFoundError', `No Services matching UUID ${uuid} found in Device.`)
      return s
    }, (s) => s.uuid)
  }

  getPrimaryServices(): Promise<FakeService[]> {
    return this.device.bt.call('services', ['bleServices', this.device.id], () => {
      this.live()
      if (this.device.services.length === 0) throw domError('NotFoundError', 'No Services found in device.')
      return [...this.device.services]
    }, (ss) => ss.map((s) => s.uuid))
  }
}

class FakeService {
  readonly isPrimary = true
  readonly chars: FakeCharacteristic[]
  constructor(readonly device: FakeDevice, readonly uuid: string, chars: BleCharacteristicScript[]) {
    this.chars = chars.map((c) => new FakeCharacteristic(this, c))
  }

  getCharacteristic(name: BluetoothCharacteristicUUID): Promise<FakeCharacteristic> {
    return this.device.bt.call('characteristic', ['bleCharacteristic', this.device.id, this.uuid, name], () => {
      const uuid = resolveUuid('Characteristic', name)
      const c = this.chars.find((x) => x.uuid === uuid)
      if (!c) throw domError('NotFoundError', `No Characteristics matching UUID ${uuid} found in Service with UUID ${this.uuid}.`)
      return c
    }, (c) => [c.uuid, c.propertyList])
  }

  getCharacteristics(): Promise<FakeCharacteristic[]> {
    return this.device.bt.call('characteristics', ['bleCharacteristics', this.device.id, this.uuid], () => {
      if (this.chars.length === 0) throw domError('NotFoundError', `No Characteristics found in service ${this.uuid}.`)
      return [...this.chars]
    }, (cs) => cs.map((c) => [c.uuid, c.propertyList]))
  }
}

class FakeCharacteristic extends Listeners {
  readonly uuid: string
  readonly properties: Record<string, boolean>
  readonly propertyList: string[]
  value: DataView | null = null
  notifying = false
  private readValueBytes: number[]

  constructor(readonly service: FakeService, c: BleCharacteristicScript) {
    super()
    this.uuid = c.uuid
    this.propertyList = c.properties
    const all = ['broadcast', 'read', 'writeWithoutResponse', 'write', 'notify', 'indicate', 'authenticatedSignedWrites', 'reliableWrite', 'writableAuxiliaries']
    this.properties = Object.fromEntries(all.map((p) => [p, c.properties.includes(p)]))
    this.readValueBytes = c.value ?? []
  }

  private get bt(): FakeBluetooth {
    return this.service.device.bt
  }

  private where(): [string, string, string] {
    return [this.service.device.id, this.service.uuid, this.uuid]
  }

  readValue(): Promise<DataView> {
    return this.bt.call('read', ['bleRead', ...this.where()], () => {
      if (!this.service.device.gatt.connected) throw domError('NetworkError', 'GATT Server is disconnected. Cannot perform GATT operations. (Re)connect first with `device.gatt.connect`.')
      if (!this.properties.read) throw domError('NotSupportedError', 'GATT operation not permitted.')
      this.value = new DataView(new Uint8Array(this.readValueBytes).buffer)
      return this.value
    }, () => this.readValueBytes)
  }

  private write(kind: string, v: BufferSource): Promise<void> {
    return this.bt.call('write', [kind, ...this.where(), bytesOf(v)], () => {
      if (!this.service.device.gatt.connected) throw domError('NetworkError', 'GATT Server is disconnected. Cannot perform GATT operations. (Re)connect first with `device.gatt.connect`.')
      // writeValue takes whichever write the characteristic has; the others need theirs.
      const p = this.properties
      const allowed = kind === 'bleWriteNoResponse' ? p.writeWithoutResponse : p.write || (kind === 'bleWrite' && p.writeWithoutResponse)
      if (!allowed) throw domError('NotSupportedError', 'GATT operation not permitted.')
    })
  }

  writeValue(v: BufferSource): Promise<void> {
    return this.write('bleWrite', v)
  }

  writeValueWithResponse(v: BufferSource): Promise<void> {
    return this.write('bleWriteWithResponse', v)
  }

  writeValueWithoutResponse(v: BufferSource): Promise<void> {
    return this.write('bleWriteNoResponse', v)
  }

  startNotifications(): Promise<FakeCharacteristic> {
    return this.bt.call('notify', ['bleNotifyStart', ...this.where()], () => {
      if (!this.service.device.gatt.connected) throw domError('NetworkError', 'GATT Server is disconnected. Cannot perform GATT operations. (Re)connect first with `device.gatt.connect`.')
      if (!this.properties.notify && !this.properties.indicate) throw domError('NotSupportedError', 'GATT operation not permitted.')
      this.notifying = true
      return this
    })
  }

  stopNotifications(): Promise<FakeCharacteristic> {
    return this.bt.call('notify', ['bleNotifyStop', ...this.where()], () => {
      this.notifying = false
      return this
    })
  }

  changed(bytes: number[]): void {
    this.value = new DataView(new Uint8Array(bytes).buffer)
    this.dispatch('characteristicvaluechanged')
  }
}
