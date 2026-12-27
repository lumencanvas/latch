/**
 * Serial ports a Rust node holds across Stop and Play, opening them with its own settings and
 * writing through a writer it flushes, aborts and lets go of (DMX Out). Ports are known by a number
 * of this host's own.
 */
import { holdBreak, type Port } from '@/registry/outputs/dmx-out/interface'
import type { WebSerial } from '@/registry/connectivity/shared'
import { holdEngineAwake } from '@/services/engineAwake'
import { isKioskRunning } from '@/services/kiosk'
import { Tickets } from './tickets'

type Ended = { failed?: string }
interface Info { port: number; vendor?: number; product?: number; open: boolean }

export class HeldPorts {
  private readonly ports: Port[] = []
  private readonly writers = new Map<number, WritableStreamDefaultWriter<Uint8Array>>()
  /** An open port keeps the engine running in a hidden page: the lights want a steady stream. */
  private readonly awake = new Map<number, Promise<() => void>>()
  private readonly work = new Tickets<Ended>()
  private readonly lists = new Tickets<{ ports: Info[] }>()

  number(port: Port): number {
    const known = this.ports.indexOf(port)
    return known === -1 ? this.ports.push(port) - 1 : known
  }

  port(n: number): Port {
    return this.ports[n]
  }

  list(): number {
    const api = (navigator as Navigator & { serial?: WebSerial }).serial
    return this.lists.start((api?.getPorts() ?? Promise.resolve([])).catch(() => []).then((ports) => ({ ports: ports.map((p) => this.info(p)) })))
  }

  listed(ticket: number): { ports: Info[] } | undefined {
    return this.lists.take(ticket)
  }

  info(port: Port | number): Info {
    const n = typeof port === 'number' ? port : this.number(port)
    const { usbVendorId: vendor, usbProductId: product } = this.ports[n].getInfo()
    return { port: n, vendor, product, open: !!(this.ports[n].readable || this.ports[n].writable) }
  }

  open(n: number, options: Parameters<Port['open']>[0]): number {
    return this.start(async () => {
      await this.ports[n].open(options)
      const writer = this.ports[n].writable?.getWriter()
      if (!writer) throw new Error('the port has nothing to write to')
      this.writers.set(n, writer)
      this.awake.set(n, holdEngineAwake('DMX Out'))
    })
  }

  hasSignals(n: number): boolean {
    return typeof this.ports[n].setSignals === 'function'
  }

  write(n: number, bytes: Uint8Array, afterBreak: boolean): number {
    return this.start(async () => {
      if (afterBreak) {
        await this.ports[n].setSignals?.({ break: true })
        holdBreak()
        await this.ports[n].setSignals?.({ break: false })
      }
      await this.writer(n).write(bytes)
    })
  }

  /** Waits until what was written has gone. */
  flush(n: number): number {
    return this.start(() => this.writer(n).close())
  }

  abort(n: number): void {
    this.writers.get(n)?.abort().catch(() => {})
  }

  close(n: number): number {
    return this.start(async () => {
      void this.awake.get(n)?.then((release) => release())
      this.awake.delete(n)
      try {
        this.writers.get(n)?.releaseLock()
      } catch {
        // Released already.
      }
      this.writers.delete(n)
      await this.ports[n].close()
    })
  }

  ended(ticket: number): Ended | undefined {
    return this.work.take(ticket)
  }

  kiosk(): boolean {
    return isKioskRunning()
  }

  private writer(n: number): WritableStreamDefaultWriter<Uint8Array> {
    const writer = this.writers.get(n)
    if (!writer) throw new Error('not open')
    return writer
  }

  private start(job: () => Promise<void>): number {
    return this.work.start(job().then(() => ({}), (e: unknown) => ({ failed: e instanceof Error ? e.message : String(e) })))
  }
}
