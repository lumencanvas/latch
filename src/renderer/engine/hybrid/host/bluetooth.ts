/**
 * Web Bluetooth for the Rust nodes: the devices the page was given, by id, and each GATT call's
 * answer, taken once it's there. The devices granted are `BleAdapter`'s, so one paired from the
 * app or by a TypeScript node is found, and the link to a device is shared with its adapters.
 */
import { BleAdapter } from '@/services/connections/adapters/BleAdapter'
import { Tickets } from './tickets'

/** What a call gives: what it answers with, `{ done: true }` for nothing, or why it failed. */
type Answer =
  | { done: true }
  | { device: BluetoothDevice }
  | { devices: BluetoothDevice[] }
  | { service: string }
  | { services: string[] }
  | { characteristic: Characteristic }
  | { characteristics: Characteristic[] }
  | { bytes: Uint8Array }
  | { failed: string; message: string }

/** A characteristic's UUID and the properties it has. */
type Characteristic = [string, string[]]

type BleEvent = { characteristic: string; bytes: Uint8Array } | { drop: true }

/** How a write is asked for: the browser's three calls. */
type Write = 'writeValue' | 'writeValueWithResponse' | 'writeValueWithoutResponse'

const PROPERTIES = ['broadcast', 'read', 'writeWithoutResponse', 'write', 'notify', 'indicate', 'authenticatedSignedWrites', 'reliableWrite', 'writableAuxiliaries'] as const

/** A device a node uses: its GATT objects by UUID, and who listens to it. */
interface Known {
  device: BluetoothDevice
  services: Map<string, BluetoothRemoteGATTService>
  /** By `<service>/<characteristic>`. */
  characteristics: Map<string, BluetoothRemoteGATTCharacteristic>
  listeners: Map<number, BleEvent[]>
  dropped: () => void
}

const bytesOf = (v: DataView): Uint8Array => new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))

export class BluetoothHost {
  private readonly known = new Map<string, Known>()
  /** The devices whose link the nodes hold (one hold among `BleAdapter`'s, however many nodes). */
  private readonly held = new Set<string>()
  private readonly listening = new Map<number, Known>()
  private readonly heardBy = new WeakSet<BluetoothRemoteGATTCharacteristic>()
  private readonly answers = new Tickets<Answer>()
  private made = 0
  /** Calls not answered yet. */
  asked = 0

  /** `arrived`: an answer or an event came, so what waits for it needn't wait for the next frame. */
  constructor(private readonly arrived: () => void) {}

  supported(): boolean {
    return 'bluetooth' in navigator
  }

  /** The chooser: the browser shows it only just after a click. */
  request(options: RequestDeviceOptions): number {
    return this.ask(async () => {
      const device = await (navigator as Navigator & { bluetooth: Bluetooth }).bluetooth.requestDevice(options)
      BleAdapter.grant(device)
      this.know(device)
      return { device }
    })
  }

  /** The device with this id, if the page was given it, this visit or one the browser remembers. */
  granted(id: string): number {
    return this.ask(async () => {
      const device = await BleAdapter.getDeviceById(id)
      if (device) this.know(device)
      return { devices: device ? [device] : [] }
    })
  }

  /** Every device the browser remembers. */
  devices(): number {
    return this.ask(async () => ({ devices: await BleAdapter.getPairedDevices() }))
  }

  /** A device a page node handed on. */
  know(device: BluetoothDevice): void {
    const known = this.known.get(device.id)
    if (known?.device === device) return
    // The browser may give a new object for a device it gave before: its listeners move to it.
    known?.device.removeEventListener('gattserverdisconnected', known.dropped)
    const listeners = known?.listeners ?? new Map<number, BleEvent[]>()
    const dropped = (): void => {
      for (const events of listeners.values()) events.push({ drop: true })
      this.arrived()
    }
    device.addEventListener('gattserverdisconnected', dropped)
    const now: Known = { device, services: new Map(), characteristics: new Map(), listeners, dropped }
    this.known.set(device.id, now)
    for (const [ticket, k] of this.listening) if (k === known) this.listening.set(ticket, now)
  }

  name(id: string): string | undefined {
    return this.known.get(id)?.device.name ?? undefined
  }

  connect(id: string): number {
    return this.ask(async () => {
      const { device } = this.find(id)
      if (!device.gatt) throw new Error('GATT not available on device')
      await BleAdapter.connectWithin(device.gatt, BleAdapter.connectTimeoutMs)
      if (!this.held.has(id)) {
        this.held.add(id)
        BleAdapter.holdLink(id)
      }
      return { done: true }
    })
  }

  /** Unless a TypeScript node still uses the link. */
  disconnect(id: string): void {
    const last = !this.held.delete(id) || BleAdapter.releaseLink(id)
    if (last) this.known.get(id)?.device.gatt?.disconnect()
  }

  service(id: string, name: BluetoothServiceUUID): number {
    return this.ask(async () => {
      const known = this.find(id)
      const service = await this.server(known).getPrimaryService(name)
      known.services.set(service.uuid, service)
      return { service: service.uuid }
    })
  }

  services(id: string): number {
    return this.ask(async () => {
      const known = this.find(id)
      const services = await this.server(known).getPrimaryServices()
      for (const s of services) known.services.set(s.uuid, s)
      return { services: services.map((s) => s.uuid) }
    })
  }

  characteristic(id: string, service: string, name: BluetoothCharacteristicUUID): number {
    return this.ask(async () => {
      const known = this.find(id)
      return { characteristic: this.keep(known, service, await this.serviceOf(known, service).getCharacteristic(name)) }
    })
  }

  characteristics(id: string, service: string): number {
    return this.ask(async () => {
      const known = this.find(id)
      const all = await this.serviceOf(known, service).getCharacteristics()
      return { characteristics: all.map((c) => this.keep(known, service, c)) }
    })
  }

  notify(id: string, service: string, characteristic: string, on: boolean): number {
    return this.ask(async () => {
      const c = this.characteristicOf(id, service, characteristic)
      await (on ? c.startNotifications() : c.stopNotifications())
      return { done: true }
    })
  }

  write(id: string, service: string, characteristic: string, bytes: Uint8Array<ArrayBuffer>, how: Write): number {
    return this.ask(async () => {
      await this.characteristicOf(id, service, characteristic)[how](bytes)
      return { done: true }
    })
  }

  read(id: string, service: string, characteristic: string): number {
    return this.ask(async () => ({ bytes: bytesOf(await this.characteristicOf(id, service, characteristic).readValue()) }))
  }

  answer(ticket: number): Answer | undefined {
    return this.answers.take(ticket)
  }

  ignore(ticket: number): void {
    this.answers.drop(ticket)
  }

  listen(id: string): number {
    const known = this.known.get(id)
    const ticket = ++this.made
    if (!known) return ticket
    known.listeners.set(ticket, [])
    this.listening.set(ticket, known)
    return ticket
  }

  heard(listener: number): BleEvent[] {
    return this.listening.get(listener)?.listeners.get(listener)?.splice(0) ?? []
  }

  unlisten(listener: number): void {
    this.listening.get(listener)?.listeners.delete(listener)
    this.listening.delete(listener)
  }

  /** `work` is asked for at once: the chooser needs the click that led here. */
  private ask(work: () => Promise<Answer>): number {
    this.asked++
    const answered = work().catch((e: unknown): Answer => {
      const { name, message } = e instanceof Error ? e : new Error(String(e))
      return { failed: name, message }
    })
    const ticket = this.answers.start(answered)
    // After the ticket has its answer.
    void answered.then(() => {
      this.asked--
      this.arrived()
    })
    return ticket
  }

  private find(id: string): Known {
    const known = this.known.get(id)
    if (!known) throw new DOMException('Bluetooth Device is no longer in range.', 'NetworkError')
    return known
  }

  private server({ device }: Known): BluetoothRemoteGATTServer {
    if (!device.gatt) throw new Error('GATT not available on device')
    return device.gatt
  }

  private serviceOf(known: Known, service: string): BluetoothRemoteGATTService {
    const s = known.services.get(service)
    if (!s) throw new DOMException('GATT Server is disconnected.', 'NetworkError')
    return s
  }

  private characteristicOf(id: string, service: string, characteristic: string): BluetoothRemoteGATTCharacteristic {
    const c = this.find(id).characteristics.get(`${service}/${characteristic}`)
    if (!c) throw new DOMException('GATT Server is disconnected.', 'NetworkError')
    return c
  }

  /** What a characteristic notifies goes to everyone listening to its device. */
  private keep(known: Known, service: string, c: BluetoothRemoteGATTCharacteristic): Characteristic {
    known.characteristics.set(`${service}/${c.uuid}`, c)
    if (!this.heardBy.has(c)) {
      this.heardBy.add(c)
      c.addEventListener('characteristicvaluechanged', () => {
        if (!c.value || known.listeners.size === 0) return
        const bytes = bytesOf(c.value)
        for (const events of known.listeners.values()) events.push({ characteristic: c.uuid, bytes })
        this.arrived()
      })
    }
    return [c.uuid, PROPERTIES.filter((p) => c.properties[p])]
  }
}
