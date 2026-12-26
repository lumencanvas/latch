/**
 * The page's MIDI for the Rust nodes: its one MIDIAccess (services/midi/midi.ts, shared with Learn
 * and the TypeScript nodes), and what happens to its ports, told to each node that asked.
 */
import { midiSupported, requestMidiAccess } from '@/services/midi/midi'

type Access = Awaited<ReturnType<typeof requestMidiAccess>>

interface Port { id: string; name: string; input: boolean; connected: boolean; serial: number }

type MidiEvent =
  | { plug: Port }
  | { unplug: string }
  | { message: Uint8Array; id: string; at: number }
  | { ready: true }
  | { refused: string; message: string }

interface Subscriber {
  events: MidiEvent[]
  /** The input it listens to ('' = all of them); null for a sender, which hears no messages. */
  device: string | null
  listening: Set<MIDIInput>
  hear: (e: Event) => void
}

export class MidiHost {
  private access: Access | null = null
  private readonly subscribers = new Map<number, Subscriber>()
  private made = 0
  /** Tells a port unplugged and plugged in again (a new MIDIPort) from the one before. */
  private readonly serials = new WeakMap<MIDIPort, number>()
  private serialled = 0
  /** When access was last refused (`performance.now()`): it isn't asked for again at once. */
  refusedAt: number | undefined

  supported(): boolean {
    return midiSupported()
  }

  /** Ask for the page's access. The answer reaches every subscriber. */
  request(): void {
    requestMidiAccess().then((access) => {
      this.adopt(access)
      this.tell({ ready: true })
    }, (e: Error) => {
      this.refusedAt = performance.now()
      this.tell({ refused: e.name, message: e.message })
    })
  }

  subscribe(device: string | null): number {
    const events: MidiEvent[] = []
    const hear = (e: Event): void => {
      const { data, timeStamp } = e as MIDIMessageEvent
      if (data) events.push({ message: new Uint8Array(data), id: (e.currentTarget as MIDIInput).id, at: timeStamp })
    }
    const s: Subscriber = { events, device, listening: new Set(), hear }
    this.subscribers.set(++this.made, s)
    this.attach(s)
    return this.made
  }

  ports(): Port[] {
    return this.access ? [...this.access.inputs.values(), ...this.access.outputs.values()].map((p) => this.port(p)) : []
  }

  events(subscriber: number): MidiEvent[] {
    return this.subscribers.get(subscriber)?.events.splice(0) ?? []
  }

  unsubscribe(subscriber: number): void {
    const s = this.subscribers.get(subscriber)
    this.subscribers.delete(subscriber)
    for (const input of s?.listening ?? []) input.removeEventListener('midimessage', s!.hear)
  }

  send(id: string, bytes: Uint8Array, at: number | undefined): void {
    try {
      this.access?.outputs.get(id)?.send(bytes, at)
    } catch {
      // Unplugged as it was sent: the statechange tells the node.
    }
  }

  /** False where the port can't drop what it has queued (Chrome's). */
  clear(id: string): boolean {
    const port = this.access?.outputs.get(id) as (MIDIOutput & { clear?: () => void }) | undefined
    if (typeof port?.clear !== 'function') return false
    try {
      port.clear()
      return true
    } catch {
      return false
    }
  }

  private adopt(access: Access): void {
    if (this.access === access) return
    this.access?.removeEventListener('statechange', this.changed)
    this.access = access
    access.addEventListener('statechange', this.changed)
    for (const port of this.ports()) this.tell({ plug: port })
    for (const s of this.subscribers.values()) this.attach(s)
  }

  private readonly changed = (e: Event): void => {
    const port = (e as MIDIConnectionEvent).port
    if (!port) return
    this.tell(port.state === 'disconnected' ? { unplug: port.id } : { plug: this.port(port) })
    for (const s of this.subscribers.values()) this.attach(s)
  }

  /** Listen to the inputs a subscriber wants, and to no others: listening opens a port. */
  private attach(s: Subscriber): void {
    if (s.device === null || !this.access) return
    for (const input of this.access.inputs.values()) {
      if (input.state === 'disconnected' || (s.device && input.name !== s.device) || s.listening.has(input)) continue
      input.addEventListener('midimessage', s.hear)
      s.listening.add(input)
    }
    for (const input of s.listening) if (input.state === 'disconnected') s.listening.delete(input)
  }

  private tell(event: MidiEvent): void {
    for (const s of this.subscribers.values()) s.events.push(event)
  }

  private port(port: MIDIPort): Port {
    let serial = this.serials.get(port)
    if (serial === undefined) this.serials.set(port, serial = ++this.serialled)
    return { id: port.id, name: port.name ?? '', input: port.type === 'input', connected: port.state !== 'disconnected', serial }
  }
}
