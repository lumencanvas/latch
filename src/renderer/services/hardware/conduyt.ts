/**
 * CONDUYT boards (node parity plan, 4.7) through conduyt-js over WebSerial, loaded lazily.
 *
 * The serial port is chosen from the node's button (requestPort needs a click) and kept for the
 * session, so Play reconnects to it without asking again; the connection itself is the node's
 * runtime state, closed on Stop and delete. Commands to the board go one at a time through a
 * queue (the board answers each), and writes are sent only when a value changes, the latest
 * winning, so a slider moving every frame doesn't flood the link.
 */
import { defineLifecycle } from '@/engine/nodeState'
import { resourceAlive, resourceKey, resourceKeyAsync } from '@/services/flowOfNode'

type Sdk = typeof import('conduyt-js')
/** Web Serial isn't in this project's DOM types: the little we use of it. */
type SerialPort = object
interface Serial { requestPort(): Promise<SerialPort> }
type Device = InstanceType<Sdk['ConduytDevice']>

// ── Ports chosen per node (session) ──────────────────────────────────────────

/** Chosen ports by flow + node (see flowOfNode.ts: an imported flow can't borrow one by node id). */
const ports = new Map<string, SerialPort>()
/** A connection to a port that is still closing: the next open of that port waits for it. */
const closing = new Map<string, Promise<void>>()

/** Ask for the board's serial port (call inside a click). False when cancelled. */
export async function chooseBoardPort(nodeId: string): Promise<boolean> {
  const serial = (navigator as Navigator & { serial?: Serial }).serial
  if (!serial) throw new Error('Web Serial needs Chrome, Edge or the desktop app')
  const key = await resourceKeyAsync(nodeId)
  if (!key) throw new Error("this node isn't in a flow")
  try {
    ports.set(key, await serial.requestPort())
    return true
  } catch (e) {
    if ((e as Error)?.name === 'NotFoundError') return false // the chooser was closed
    throw e
  }
}

export function boardPort(nodeId: string): SerialPort | undefined {
  const key = resourceKey(nodeId)
  return key ? ports.get(key) : undefined
}

defineLifecycle({
  label: 'conduyt-ports',
  gc: () => { for (const key of [...ports.keys()]) if (!resourceAlive(key)) ports.delete(key) },
})

// ── A connected board ────────────────────────────────────────────────────────

export interface PixelSetup { pin: number; count: number }

export interface Board {
  readonly status: 'connecting' | 'connected' | 'error' | 'closed'
  readonly error: string | null
  readonly firmware: string
  readonly pinCount: number
  readonly modules: string[]
  /** The input pin's latest value (raw: 0/1, or 0–1023 analog), null before the first. */
  readonly input: number | null
  setOutput(pin: number, mode: 'digital' | 'pwm', value: number): void
  setInput(pin: string, mode: 'analog' | 'digital' | 'pullup'): void
  setServo(pin: number, angle: number): void
  setPixels(setup: PixelSetup, colors: Array<[number, number, number]>): void
  close(): Promise<void>
}

const NAMED_ERRORS: Record<string, string> = {
  INVALID_PIN: 'that pin does not exist on this board',
  PIN_MODE_UNSUPPORTED: 'that pin cannot do this (check digital, PWM or analog)',
  MODULE_NOT_LOADED: 'the board firmware has no module for this (servo / NeoPixel)',
}

function describe(e: unknown, sdk: Sdk | null): string {
  const err = e as { message?: string; code?: number; name?: string }
  if (sdk && e instanceof sdk.ConduytNAKError) {
    const name = (sdk.ERR_NAMES as Record<number, string>)[err.code ?? -1] ?? ''
    return NAMED_ERRORS[name] ?? `the board refused: ${name || err.message}`
  }
  if (sdk && e instanceof sdk.ConduytTimeoutError) return 'the board stopped answering (unplugged, or firmware not running?)'
  return String(err?.message ?? e)
}

/** Connect to the node's chosen port. Rejects when no port was chosen. */
export function openBoard(nodeId: string, baudRate: number): Board {
  const key = resourceKey(nodeId)
  const port = key ? ports.get(key) : undefined
  if (!key || !port) throw new Error('choose the board first')
  let sdk: Sdk | null = null
  let device: Device | null = null
  let queue: Promise<unknown> = Promise.resolve()
  let closed = false
  const want = new Map<string, string>() // what was last sent, per channel
  let inputToken = 0 // bumped to stop the input poll (new pin/mode, or close)
  /** The newest command waiting per channel: a slow link sends the latest value, not a backlog. */
  const waiting = new Map<string, (d: Device) => Promise<unknown>>()
  let servo: { attach(pin: number): Promise<void>; write(a: number): Promise<void>; detach(): Promise<void> } | null = null
  let servoPin = -1
  let pixels: { begin(p: number, n: number): Promise<void>; setPixel(i: number, r: number, g: number, b: number): Promise<void>; show(): Promise<void> } | null = null
  let pixelSetup = ''
  let pixelBusy = false
  let pixelNext: { setup: PixelSetup; colors: Array<[number, number, number]> } | null = null

  const board = {
    status: 'connecting' as Board['status'],
    error: null as string | null,
    firmware: '',
    pinCount: 0,
    modules: [] as string[],
    input: null as number | null,
  }

  /** Run board commands one after another; a failure shows as the node's error. */
  const run = (fn: (d: Device) => Promise<unknown>) => {
    queue = queue.then(async () => {
      if (closed || !device) return
      try {
        await fn(device)
        if (board.status === 'connected') board.error = null
      } catch (e) {
        board.error = describe(e, sdk)
      }
    })
  }
  /** Queue `fn` for `channel`, replacing a command for it that hasn't been sent yet. */
  const runLatest = (channel: string, fn: (d: Device) => Promise<unknown>) => {
    const queued = waiting.has(channel)
    waiting.set(channel, fn)
    if (queued) return
    run(async (d) => {
      const f = waiting.get(channel)
      waiting.delete(channel)
      if (f) await f(d)
    })
  }
  /** Send only when `value` differs from what this channel last sent. */
  const changed = (channel: string, value: unknown) => {
    const v = JSON.stringify(value)
    if (want.get(channel) === v) return false
    want.set(channel, v)
    return true
  }

  void (async () => {
    try {
      await closing.get(key)?.catch(() => {}) // the last connection to this port finishes closing first
      if (closed) return
      sdk = await import('conduyt-js')
      const { WebSerialTransport } = await import('conduyt-js/transports/web-serial')
      const transport = new WebSerialTransport({ port: port as never, baudRate })
      const d = new sdk.ConduytDevice(transport)
      try {
        await d.connect()
      } catch (e) {
        // connect() opens the port before the handshake: close it, or every retry finds it open.
        await transport.disconnect().catch(() => {})
        throw e
      }
      if (closed) { await d.disconnect().catch(() => {}); return }
      device = d
      const caps = d.capabilities
      board.firmware = caps ? `${caps.firmwareName} ${caps.firmwareVersion.join('.')}` : ''
      board.pinCount = caps?.pins.length ?? 0
      board.modules = caps?.modules.map((m) => m.name) ?? []
      board.status = 'connected'
    } catch (e) {
      board.status = 'error'
      board.error = describe(e, sdk)
    }
  })()

  const api: Board = {
    get status() { return board.status },
    get error() { return board.error },
    get firmware() { return board.firmware },
    get pinCount() { return board.pinCount },
    get modules() { return board.modules },
    get input() { return board.input },
    setOutput(pin, mode, value) {
      if (pin < 0 || !device) return
      const v = mode === 'pwm' ? Math.round(Math.max(0, Math.min(255, value))) : value ? 1 : 0
      if (changed(`out-mode:${pin}`, mode)) run((d) => d.pin(pin).mode(mode === 'pwm' ? 'pwm' : 'output'))
      if (changed(`out:${pin}`, v)) runLatest(`out:${pin}`, (d) => d.pin(pin).write(v))
    },
    setInput(pin, mode) {
      if (!device) return
      if (!changed('in', [pin, mode])) return
      const token = ++inputToken
      board.input = null
      if (!pin) return
      const id: number | string = /^\d+$/.test(pin) ? Number(pin) : pin.toUpperCase()
      run((d) => d.pin(id).mode(mode === 'analog' ? 'analog' : mode === 'pullup' ? 'input_pullup' : 'input'))
      // Polled (about 40 Hz) through the same one-at-a-time queue, newest request winning. A pin
      // subscription can't be swapped cleanly: the old one's unsubscribe also ends a new one on the
      // same pin, and the library keeps its event handlers.
      const poll = () => {
        if (closed || token !== inputToken) return
        runLatest('in', async (d) => {
          const v = mode === 'analog' ? await d.pin(id).analogRead() : await d.pin(id).digitalRead()
          if (token === inputToken) board.input = v
        })
        setTimeout(poll, 25)
      }
      poll()
    },
    setServo(pin, angle) {
      if (!device) return
      if (pin !== servoPin) {
        const old = servo
        servoPin = pin
        want.delete('servo')
        run(async (d) => {
          if (old) await old.detach().catch(() => {})
          servo = null
          if (pin < 0) return
          const { ConduytServo } = await import('conduyt-js/modules/servo')
          const s = new ConduytServo(d)
          await s.attach(pin)
          servo = s
        })
      }
      if (pin < 0) return
      const a = Math.round(Math.max(0, Math.min(180, angle)))
      if (changed('servo', a)) runLatest('servo', async () => { await servo?.write(a) })
    },
    setPixels(setup, colors) {
      if (!device || setup.pin < 0 || setup.count <= 0) return
      if (!changed('pixels', [setup, colors])) return
      // A strip update is several commands: keep at most one running and one waiting (latest).
      pixelNext = { setup, colors }
      if (pixelBusy) return
      const drain = () => {
        const job = pixelNext
        pixelNext = null
        if (!job) { pixelBusy = false; return }
        pixelBusy = true
        run(async (d) => {
          const key = `${job.setup.pin}:${job.setup.count}`
          if (key !== pixelSetup || !pixels) {
            const { ConduytNeoPixel } = await import('conduyt-js/modules/neopixel')
            const p = new ConduytNeoPixel(d)
            await p.begin(job.setup.pin, job.setup.count)
            pixels = p
            pixelSetup = key
          }
          for (let i = 0; i < job.setup.count; i++) {
            const [r, g, b] = job.colors[i] ?? job.colors[job.colors.length - 1] ?? [0, 0, 0]
            await pixels.setPixel(i, r, g, b)
          }
          await pixels.show()
        })
        void queue.then(drain)
      }
      drain()
    },
    async close() {
      if (closed) return
      inputToken++
      const done = (async () => {
        await new Promise((r) => setTimeout(r, 50)) // let in-flight reads settle before closing the port
        closed = true
        board.status = 'closed'
        const d = device
        device = null
        try { await d?.disconnect() } catch { /* already gone */ }
      })()
      closing.set(key, done)
      await done
      if (closing.get(key) === done) closing.delete(key)
    },
  }
  return api
}

/** "#ff8000", [255,128,0], {r,g,b} or a list of those → RGB triples (0–255). */
export function toColors(value: unknown): Array<[number, number, number]> {
  const one = (c: unknown): [number, number, number] | null => {
    if (typeof c === 'string') {
      const m = /^#?([0-9a-f]{6})$/i.exec(c.trim())
      if (!m) return null
      const n = parseInt(m[1], 16)
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    }
    if (Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every((x) => typeof x === 'number')) {
      const k = c.slice(0, 3).every((x) => (x as number) <= 1) ? 255 : 1 // 0–1 or 0–255
      return c.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(255, (x as number) * k)))) as [number, number, number]
    }
    if (c && typeof c === 'object' && 'r' in c) {
      const o = c as { r: number; g: number; b: number }
      return one([o.r, o.g, o.b])
    }
    return null
  }
  const single = one(value)
  if (single) return [single]
  if (Array.isArray(value)) return value.map(one).filter((c): c is [number, number, number] => !!c)
  return []
}
