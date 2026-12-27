/** Serial ports the Rust nodes open (Web Serial), read as they speak and written when asked. */
import { closeSerialConnection, type WebSerial, type WebSerialPort } from '@/registry/connectivity/shared'
import { chosenPort } from '@/registry/outputs/dmx-out/interface'
import { boardPort } from '@/services/hardware/conduyt'
import type { HeldPorts } from './heldPorts'
import { Tickets } from './tickets'

type Connection = Parameters<typeof closeSerialConnection>[0]
type Opened = { port: number } | { failed: string }
type Written = { failed?: string }
type SerialEvent = { bytes: Uint8Array } | { ended: true; name?: string; message?: string }

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class SerialHost {
  private readonly open_ = new Map<number, { connection: Connection; events: SerialEvent[] }>()
  private readonly opens = new Tickets<Opened>((o) => { if ('port' in o) this.close(o.port) })
  private readonly writes = new Tickets<Written>()
  /** Ports still closing: the browser refuses to open one until it has. */
  private readonly closing = new Map<WebSerialPort, Promise<void>>()
  private made = 0

  /** `heard`: a port spoke, so what waits on its answer needn't wait for the next frame. */
  constructor(private readonly heard: () => void, private readonly held: HeldPorts) {}

  supported(): boolean {
    return 'serial' in navigator
  }

  /** Ask the person for a port and open it: the browser asks only just after a click. */
  open(baudRate: number): number {
    return this.opening((navigator as Navigator & { serial: WebSerial }).serial.requestPort(), baudRate)
  }

  /** The port a node's Choose button chose, by a number of this host's own. */
  chosen(node: string): number | undefined {
    const port = (boardPort(node) as WebSerialPort | undefined) ?? chosenPort(node)
    return port && this.held.number(port)
  }

  openChosen(port: number, baudRate: number): number {
    return this.opening(Promise.resolve(this.held.port(port)), baudRate)
  }

  opened(ticket: number): Opened | undefined {
    return this.opens.take(ticket)
  }

  /** Its node left before it opened. */
  dropOpen(ticket: number): void {
    this.opens.drop(ticket)
  }

  read(port: number): SerialEvent[] {
    return this.open_.get(port)?.events.splice(0) ?? []
  }

  write(port: number, bytes: Uint8Array): number {
    return this.writes.start(this.send(port, bytes).then(() => ({}), (e) => ({ failed: reason(e) })))
  }

  written(ticket: number): Written | undefined {
    return this.writes.take(ticket)
  }

  close(port: number): void {
    const open = this.open_.get(port)
    this.open_.delete(port)
    if (!open) return
    const { port: which } = open.connection
    const closing = closeSerialConnection(open.connection).then(() => {
      if (this.closing.get(which) === closing) this.closing.delete(which)
    })
    this.closing.set(which, closing)
  }

  private opening(chosen: Promise<WebSerialPort>, baudRate: number): number {
    return this.opens.start(this.connect(chosen, baudRate).then((port) => ({ port }), (e) => ({ failed: reason(e) })))
  }

  private async connect(chosen: Promise<WebSerialPort>, baudRate: number): Promise<number> {
    const port = await chosen
    await this.closing.get(port)
    await port.open({ baudRate })
    const connection: Connection = { port, reader: port.readable?.getReader() ?? null }
    const events: SerialEvent[] = []
    this.open_.set(++this.made, { connection, events })
    if (connection.reader) void this.listen(connection.reader, events)
    return this.made
  }

  private async listen(reader: NonNullable<Connection['reader']>, events: SerialEvent[]): Promise<void> {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        if (value) {
          events.push({ bytes: value })
          this.heard()
        }
      }
      events.push({ ended: true })
    } catch (e) {
      events.push({ ended: true, name: (e as Error).name, message: reason(e) })
    }
  }

  private async send(port: number, bytes: Uint8Array): Promise<void> {
    const writer = this.open_.get(port)?.connection.port.writable?.getWriter()
    if (!writer) return
    try {
      await writer.write(bytes)
    } finally {
      writer.releaseLock() // a failed write must not leave the stream locked for good
    }
  }
}
