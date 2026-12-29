/**
 * A stand-in Web MIDI for tests: an access with named input and output ports (EventTargets), so
 * listeners, sends and hot-plugging can be driven from a test.
 */
export class FakePort extends EventTarget {
  state: 'connected' | 'disconnected' = 'connected'
  sent: Array<{ bytes: number[]; at?: number }> = []
  constructor(public id: string, public name: string, public type: 'input' | 'output') { super() }
  /** An input receives a message from the device. */
  receive(bytes: number[], timeStamp = 0): void {
    const e = new Event('midimessage') as Event & { data: Uint8Array; timeStamp: number }
    Object.defineProperty(e, 'data', { value: new Uint8Array(bytes) })
    Object.defineProperty(e, 'timeStamp', { value: timeStamp })
    this.dispatchEvent(e)
  }
  send(bytes: number[], at?: number): void {
    if (this.state === 'disconnected') throw new Error('InvalidStateError')
    this.sent.push({ bytes: [...bytes], at })
  }
}

export class FakeAccess extends EventTarget {
  inputs = new Map<string, FakePort>()
  outputs = new Map<string, FakePort>()
  /** A MIDIConnectionEvent: it says which port. */
  private changed(port: FakePort): void {
    this.dispatchEvent(Object.assign(new Event('statechange'), { port }))
  }
  plug(port: FakePort): FakePort {
    const ports = port.type === 'input' ? this.inputs : this.outputs
    ports.set(port.id, port)
    port.state = 'connected'
    this.changed(port)
    return port
  }
  unplug(port: FakePort): void {
    port.state = 'disconnected'
    this.changed(port)
  }
}

export const settle = () => new Promise((r) => setTimeout(r, 0))
