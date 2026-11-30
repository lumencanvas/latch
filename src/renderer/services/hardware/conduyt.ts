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

/** The SDK device, loosely: nodes drive it through `send` / `run`, one command at a time. */
export type BoardDevice = Device

export interface DatastreamInfo { name: string; type: number; unit: string; writable: boolean; index: number }

export type PinReadMode = 'analog' | 'digital' | 'pullup'

/**
 * One open board, shared by every CONDUYT node wired to the Board node. Everything that talks to
 * the board goes through one queue (the board answers each command in turn); `send` keeps only the
 * newest waiting command per channel, so a value changing every frame never builds a backlog.
 * Modules the firmware has one of (servo, NeoPixel, OLED, DHT, encoder, stepper) are claimed by
 * one node at a time.
 */
export interface Board {
  readonly status: 'connecting' | 'connected' | 'error' | 'closed'
  readonly error: string | null
  readonly firmware: string
  readonly pinCount: number
  readonly modules: string[]
  readonly datastreams: DatastreamInfo[]
  /** Queue a command; resolves with its result, rejects with a readable error. */
  run<T>(fn: (d: BoardDevice) => Promise<T>): Promise<T>
  /** Queue a command for `channel`, replacing one for it that hasn't been sent yet. */
  send(channel: string, fn: (d: BoardDevice) => Promise<unknown>, onError?: (message: string) => void): void
  /** True (and remembered) when `value` differs from what `channel` last sent. */
  changed(channel: string, value: unknown): boolean
  /** Forget what channels starting with `prefix` sent, so the next value is sent again. */
  forget(prefix: string): void
  /** Keep `pin` read for `owner` (about 40 Hz); `value(owner)` has the latest. */
  watch(owner: string, pin: string, mode: PinReadMode): void
  unwatch(owner: string): void
  value(owner: string): number | null
  /** Take a module the firmware has one of. Returns null when it's yours, or why it isn't. */
  claim(module: string, owner: string): string | null
  release(owner: string): void
  /** Explain an error the way the nodes show it. */
  describe(e: unknown): string
  /** Legacy single-node pins (CONDUYT Board's built-in pins from 1.6). */
  readonly input: number | null
  setOutput(pin: number, mode: 'digital' | 'pwm', value: number): void
  setInput(pin: string, mode: PinReadMode): void
  setServo(pin: number, angle: number): void
  setPixels(setup: PixelSetup, colors: Array<[number, number, number]>): void
  close(): Promise<void>
}

const NAMED_ERRORS: Record<string, string> = {
  INVALID_PIN: 'that pin does not exist on this board',
  PIN_MODE_UNSUPPORTED: 'that pin cannot do this (check digital, PWM or analog)',
  MODULE_NOT_LOADED: 'the board firmware has no module for this',
  UNKNOWN_DATASTREAM: 'the firmware has no datastream by that name',
}

function describe(e: unknown, sdk: Sdk | null): string {
  const err = e as { message?: string; code?: number; name?: string }
  if (sdk && e instanceof sdk.ConduytNAKError) {
    const name = (sdk.ERR_NAMES as Record<number, string>)[err.code ?? -1] ?? ''
    return NAMED_ERRORS[name] ?? `the board refused: ${name || err.message}`
  }
  if (sdk && e instanceof sdk.ConduytTimeoutError) return 'the board stopped answering (unplugged, or firmware not running?)'
  if (sdk && e instanceof sdk.ConduytCapabilityError) return String(err.message ?? e).replace(/^Module "(\w+)" not found$/, 'the firmware has no $1 module')
  return String(err?.message ?? e)
}

/** A pin name as the SDK wants it: a number, or "A0". */
export function pinId(pin: string | number): number | string {
  const t = String(pin).trim()
  return /^\d+$/.test(t) ? Number(t) : t.toUpperCase()
}

/** Bytes per value of each datastream type (bool…float32); strings and bytes vary. */
const DS_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 1, 4: 2, 5: 2, 6: 4, 7: 4 }

/**
 * A datastream read's reply → a value. The reply may start with the stream's index (events do);
 * for fixed-size types the length tells, for strings and bytes the leading index does.
 */
export function decodeDatastream(ds: Pick<DatastreamInfo, 'type' | 'index'>, payload: Uint8Array): boolean | number | string | Uint8Array {
  const size = DS_SIZES[ds.type]
  let raw = payload
  if (size ? payload.length === size + 1 : payload[0] === ds.index && payload.length > 0) raw = payload.subarray(1)
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  try {
    switch (ds.type) {
      case 1: return raw[0] !== 0
      case 2: return view.getInt8(0)
      case 3: return raw[0]
      case 4: return view.getInt16(0, true)
      case 5: return view.getUint16(0, true)
      case 6: return view.getInt32(0, true)
      case 7: return view.getFloat32(0, true)
      case 8: return new TextDecoder().decode(raw)
      default: return new Uint8Array(raw)
    }
  } catch {
    return new Uint8Array(raw) // shorter than its type: show the bytes
  }
}

/** Connect to the node's chosen port. Throws when no port was chosen. */
export function openBoard(nodeId: string, baudRate: number): Board {
  const key = resourceKey(nodeId)
  const port = key ? ports.get(key) : undefined
  if (!key || !port) throw new Error('choose the board first')
  let sdk: Sdk | null = null
  let device: Device | null = null
  let queue: Promise<unknown> = Promise.resolve()
  let closed = false
  const sent = new Map<string, string>() // what was last sent, per channel
  /** The newest command waiting per channel: a slow link sends the latest value, not a backlog. */
  const waiting = new Map<string, { fn: (d: Device) => Promise<unknown>; onError?: (m: string) => void }>()
  const watches = new Map<string, { pin: number | string; mode: PinReadMode; value: number | null; token: number }>()
  let watchToken = 0
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  const claims = new Map<string, string>() // module → owner
  // Legacy built-in pins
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
    datastreams: [] as DatastreamInfo[],
  }

  const run = <T>(fn: (d: Device) => Promise<T>): Promise<T> => {
    const result = queue.then(async () => {
      if (closed || !device) throw new Error('the board is not connected')
      try {
        return await fn(device)
      } catch (e) {
        throw new Error(describe(e, sdk))
      }
    })
    queue = result.catch(() => {})
    return result
  }
  /** Legacy path: a failure shows as the Board node's error. */
  const runShown = (fn: (d: Device) => Promise<unknown>) => {
    void run(fn).then(
      () => { if (board.status === 'connected') board.error = null },
      (e: Error) => { if (!closed) board.error = e.message },
    )
  }
  const send = (channel: string, fn: (d: Device) => Promise<unknown>, onError?: (m: string) => void) => {
    const queued = waiting.has(channel)
    waiting.set(channel, { fn, onError })
    if (queued) return
    void run(async (d) => {
      const w = waiting.get(channel)
      waiting.delete(channel)
      if (!w) return
      try {
        await w.fn(d)
      } catch (e) {
        const m = describe(e, sdk)
        if (w.onError) w.onError(m)
        else board.error = m
      }
    }).catch(() => {})
  }
  const changed = (channel: string, value: unknown) => {
    const v = JSON.stringify(value)
    if (sent.get(channel) === v) return false
    sent.set(channel, v)
    return true
  }

  // Pin reads are polled through the queue (about 40 Hz each, newest winning). A pin subscription
  // can't be swapped cleanly: the old one's unsubscribe also ends a new one on the same pin, and the
  // library never drops its event handlers.
  const poll = () => {
    pollTimer = null
    if (closed || watches.size === 0) return
    for (const [owner, w] of watches) {
      const token = w.token
      send(`in:${owner}`, async (d) => {
        const v = w.mode === 'analog' ? await d.pin(w.pin).analogRead() : await d.pin(w.pin).digitalRead()
        if (watches.get(owner)?.token === token) w.value = v
      }, () => {})
    }
    pollTimer = setTimeout(poll, 25)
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
      board.datastreams = (caps?.datastreams ?? []).map((ds) => ({ name: ds.name, type: ds.type, unit: ds.unit, writable: ds.writable, index: ds.index }))
      board.status = 'connected'
      if (watches.size && !pollTimer) poll()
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
    get datastreams() { return board.datastreams },
    get input() { return watches.get('legacy')?.value ?? null },
    run,
    send,
    changed,
    forget(prefix) { for (const k of [...sent.keys()]) if (k.startsWith(prefix)) sent.delete(k) },
    watch(owner, pin, mode) {
      const id = pinId(pin)
      const cur = watches.get(owner)
      if (cur && cur.pin === id && cur.mode === mode) return
      const w = { pin: id, mode, value: null, token: ++watchToken }
      watches.set(owner, w)
      send(`in-mode:${owner}`, (d) => d.pin(id).mode(mode === 'analog' ? 'analog' : mode === 'pullup' ? 'input_pullup' : 'input'), () => {})
      if (device && !pollTimer) poll()
    },
    unwatch(owner) {
      watches.delete(owner)
      waiting.delete(`in:${owner}`)
    },
    value(owner) { return watches.get(owner)?.value ?? null },
    claim(module, owner) {
      const by = claims.get(module)
      if (by && by !== owner) return `another node already drives this board's ${module} (the firmware has one)`
      claims.set(module, owner)
      return null
    },
    release(owner) { for (const [m, o] of [...claims]) if (o === owner) claims.delete(m) },
    describe: (e) => describe(e, sdk),
    setOutput(pin, mode, value) {
      if (pin < 0 || !device) return
      const v = mode === 'pwm' ? Math.round(Math.max(0, Math.min(255, value))) : value ? 1 : 0
      if (changed(`out-mode:${pin}`, mode)) runShown((d) => d.pin(pin).mode(mode === 'pwm' ? 'pwm' : 'output'))
      if (changed(`out:${pin}`, v)) send(`out:${pin}`, (d) => d.pin(pin).write(v))
    },
    setInput(pin, mode) {
      if (!pin) { api.unwatch('legacy'); return }
      api.watch('legacy', pin, mode)
    },
    setServo(pin, angle) {
      if (!device) return
      if (pin !== servoPin) {
        const old = servo
        servoPin = pin
        sent.delete('servo')
        runShown(async (d) => {
          if (old) await old.detach().catch(() => {})
          servo = null
          if (pin < 0) return
          const { ConduytServo } = await import('conduyt-js/modules/servo')
          const sv = new ConduytServo(d)
          await sv.attach(pin)
          servo = sv
        })
      }
      if (pin < 0) return
      const a = Math.round(Math.max(0, Math.min(180, angle)))
      if (changed('servo', a)) send('servo', async () => { await servo?.write(a) })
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
        runShown(async (d) => {
          const k = `${job.setup.pin}:${job.setup.count}`
          if (k !== pixelSetup || !pixels) {
            const { ConduytNeoPixel } = await import('conduyt-js/modules/neopixel')
            const px = new ConduytNeoPixel(d)
            await px.begin(job.setup.pin, job.setup.count)
            pixels = px
            pixelSetup = k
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
      watches.clear()
      if (pollTimer) clearTimeout(pollTimer)
      pollTimer = null
      const done = (async () => {
        await new Promise((r) => setTimeout(r, 50)) // let in-flight reads settle before closing the port
        closed = true
        board.status = 'closed'
        waiting.clear()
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
