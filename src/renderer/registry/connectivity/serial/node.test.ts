/** Serial against a stand-in Web Serial port whose reader is fed chunk by chunk. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/connectivity/serial'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its Web MIDI / Web Serial is a mock of its own, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()


type Read = { value?: Uint8Array; done: boolean }
class FakeReader {
  waiting: { ok: (r: Read) => void; fail: (e: Error) => void } | null = null
  queued: Read[] = []
  cancelled = false
  released = false
  read() {
    if (this.queued.length) return Promise.resolve(this.queued.shift()!)
    return new Promise<Read>((ok, fail) => (this.waiting = { ok, fail }))
  }
  push(r: Read) {
    const w = this.waiting
    this.waiting = null
    if (w) w.ok(r)
    else this.queued.push(r)
  }
  /** The device is unplugged mid-read. */
  lose() {
    const e = new Error('The device has been lost.')
    e.name = 'NetworkError'
    this.waiting?.fail(e)
  }
  cancel() {
    this.cancelled = true
    this.push({ done: true })
    return Promise.resolve()
  }
  releaseLock() {
    this.released = true
  }
}
class FakePort {
  reader = new FakeReader()
  opened: { baudRate: number } | null = null
  closed = false
  written: string[] = []
  writeError: Error | null = null
  readable = { getReader: () => this.reader }
  writable = {
    getWriter: () => ({
      write: async (b: Uint8Array) => {
        if (this.writeError) throw this.writeError
        this.written.push(new TextDecoder().decode(b))
      },
      releaseLock: () => {},
    }),
  }
  getInfo() {
    return {}
  }
  async open(o: { baudRate: number }) {
    this.opened = o
  }
  async close() {
    this.closed = true
  }
}

let port: FakePort
let refuse: Error | null
const requestPort = vi.fn(async () => {
  if (refuse) throw refuse
  return port
})
const frame = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'ser', controls, inputs })
const on = (inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}) =>
  frame({ connect: true, ...controls }, inputs)
const flush = () => new Promise((r) => setTimeout(r, 0))
/** The board sends these bytes. */
const hear = async (bytes: Uint8Array | string) => {
  port.reader.push({
    value: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes,
    done: false,
  })
  await flush()
}

beforeEach(() => {
  resetNodeState()
  port = new FakePort()
  refuse = null
  requestPort.mockClear()
  Object.defineProperty(navigator, 'serial', { value: { requestPort }, configurable: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  delete (navigator as { serial?: unknown }).serial
  vi.restoreAllMocks()
})

describe('serial (Serial)', () => {
  it('says so where there is no Web Serial', async () => {
    delete (navigator as { serial?: unknown }).serial
    expect((await on()).get('error')).toBe('Web Serial API not supported')
  })

  it('opens the chosen port at the baud rate, once', async () => {
    expect((await frame()).get('connected')).toBe(false)
    const out = await on({}, { baudRate: 115200 })
    expect(port.opened).toEqual({ baudRate: 115200 })
    expect([out.get('connected'), out.get('error')]).toEqual([true, null])
    await on()
    expect(requestPort).toHaveBeenCalledTimes(1)
  })

  it('delivers every complete line, and the last number', async () => {
    await on()
    await hear('12\r\n3')
    await hear('4\nwait')
    let out = await on()
    expect([out.get('lines'), out.get('line'), out.get('value'), out.get('received')]).toEqual([
      ['12', '34'],
      '34',
      34,
      true,
    ])
    expect(out.get('data')).toBe('12\r\n34\nwait')
    out = await on()
    expect([out.get('lines'), out.get('received'), out.get('line')]).toEqual([[], false, '34'])
    await hear('ing\n')
    expect((await on()).get('line')).toBe('waiting') // the tail waited for its end
  })

  it('keeps a character whose bytes arrive in two pieces', async () => {
    await on()
    const bytes = new TextEncoder().encode('25.3°C\n') // ° is two bytes
    const cut = bytes.indexOf(0xb0)
    await hear(bytes.slice(0, cut))
    await hear(bytes.slice(cut))
    const out = await on()
    expect(out.get('line')).toBe('25.3°C')
    expect(out.get('data')).toBe('25.3°C\n')
  })

  it('asks once when the chooser is cancelled, and again after Connect is turned off and on', async () => {
    refuse = new Error('No port selected by the user.')
    expect((await on()).get('error')).toBe('No port selected by the user.')
    await on()
    expect(requestPort).toHaveBeenCalledTimes(1)
    await frame({ connect: false })
    refuse = null
    expect((await on()).get('connected')).toBe(true)
  })

  it('an unplugged board reads disconnected, without an error, and waits for Connect off and on', async () => {
    await on()
    port.reader.lose()
    await flush()
    const out = await on()
    expect([out.get('connected'), out.get('error')]).toEqual([false, null])
    expect(port.closed).toBe(true)
    expect(requestPort).toHaveBeenCalledTimes(1)
  })

  it('turning Connect off lets go of the reader, then closes the port', async () => {
    await on()
    const out = await frame({ connect: false })
    await flush()
    expect([port.reader.cancelled, port.reader.released, port.closed]).toEqual([true, true, true])
    expect(out.get('connected')).toBe(false)
  })

  it('sends text once per change; an empty value lets the same text go again', async () => {
    await on({ send: 'LED 1' })
    await on({ send: 'LED 1' })
    await on({ send: '' })
    await on({ send: 'LED 1' })
    expect(port.written).toEqual(['LED 1', 'LED 1'])
  })

  it('a write that fails says why, and is not retried every frame', async () => {
    await on()
    port.writeError = new Error('The device has been lost.')
    let out = new Map<string, unknown>()
    for (let f = 0; f < 5; f++) out = await on({ send: 'x' })
    expect(out.get('error')).toBe('Write failed: The device has been lost.')
    const tries = vi.spyOn(port.writable, 'getWriter')
    await on({ send: 'x' })
    expect(tries).not.toHaveBeenCalled()
    port.writeError = null
    out = await on({ send: 'y' })
    expect([port.written, out.get('error')]).toEqual([['y'], null])
  })

  it('on Stop closes the port', async () => {
    await on()
    resetNodeState()
    await flush()
    expect(port.closed).toBe(true)
  })
})
