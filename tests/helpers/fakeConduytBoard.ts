/**
 * A stand-in for a connected CONDUYT Board (services/hardware/conduyt.ts) for the CONDUYT node
 * tests: the same queue semantics (one command at a time, latest wins per channel), the same
 * change tracking and module claims, and a scripted device that logs every command.
 */
import type { Board, DatastreamInfo, DatastreamValue, PinReadMode } from '@/services/hardware/conduyt'

export interface FakeBoard extends Board {
  log: string[]
  pinValues: Map<string, number>
  dsValues: Map<string, Uint8Array>
  fail: Map<string, string>
  /** Replies to module commands, by "module:cmd" (as the firmware sends them, module id first). */
  moduleReplies: Map<string, Uint8Array>
  /** Read errors per watching node (what the real board reports after a failed read). */
  readErrors: Map<string, string>
  /** Values the firmware pushed, by datastream name. */
  pushed: Map<string, { value: DatastreamValue; seq: number }>
  stepperDone: { count: number; position: number }
  /** Let queued commands run. */
  flush(): Promise<void>
  status: Board['status']
}

export function fakeBoard(opts: { datastreams?: DatastreamInfo[]; modules?: string[] } = {}): FakeBoard {
  const log: string[] = []
  const pinValues = new Map<string, number>()
  const dsValues = new Map<string, Uint8Array>()
  const fail = new Map<string, string>()
  const moduleReplies = new Map<string, Uint8Array>()
  const readErrors = new Map<string, string>()
  const pushed = new Map<string, { value: DatastreamValue; seq: number }>()
  const sent = new Map<string, string>()
  const waiting = new Map<string, { fn: (d: never) => Promise<unknown>; onError?: (m: string) => void }>()
  const watches = new Map<string, { pin: string; mode: PinReadMode }>()
  const claims = new Map<string, string>()
  let queue: Promise<unknown> = Promise.resolve()

  const check = (what: string) => { if (fail.has(what)) throw new Error(fail.get(what)) }
  const device = {
    pin: (p: number | string) => ({
      mode: async (m: string) => { check(`mode:${p}`); log.push(`mode ${p} ${m}`) },
      write: async (v: number) => { check(`write:${p}`); log.push(`write ${p} ${v}`) },
      analogRead: async () => pinValues.get(String(p)) ?? 0,
      digitalRead: async () => pinValues.get(String(p)) ?? 0,
    }),
    module: (name: string) => ({
      cmd: async (cmd: number) => {
        check(`module:${name}:${cmd}`)
        log.push(`module ${name} ${cmd}`)
        return moduleReplies.get(`${name}:${cmd}`) ?? new Uint8Array()
      },
    }),
    datastream: (name: string) => ({
      read: async () => { check(`ds-read:${name}`); return dsValues.get(name) ?? new Uint8Array() },
      write: async (v: unknown) => { log.push(`ds ${name} ${JSON.stringify(v)}`) },
    }),
  }

  const run = <T>(fn: (d: never) => Promise<T>): Promise<T> => {
    const r = queue.then(() => fn(device as never))
    queue = r.catch(() => {})
    return r
  }
  const b: FakeBoard = {
    status: 'connected',
    error: null,
    firmware: 'Fake 1.0',
    pinCount: 20,
    modules: opts.modules ?? ['servo', 'neopixel', 'oled1306', 'dht', 'encoder', 'stepper'],
    datastreams: opts.datastreams ?? [],
    input: null,
    analogPins: [14, 15, 16, 17, 18, 19],
    stepperDone: { count: 0, position: 0 },
    log, pinValues, dsValues, fail, moduleReplies, readErrors, pushed,
    run: run as Board['run'],
    send(channel, fn, onError) {
      const queued = waiting.has(channel)
      waiting.set(channel, { fn: fn as never, onError })
      if (queued) return
      void run(async (d) => {
        const w = waiting.get(channel)
        waiting.delete(channel)
        try { await w?.fn(d) } catch (e) { w?.onError?.((e as Error).message) }
      })
    },
    changed(channel, value) {
      const v = JSON.stringify(value)
      if (sent.get(channel) === v) return false
      sent.set(channel, v)
      return true
    },
    forget(prefix) { for (const k of [...sent.keys()]) if (k.startsWith(prefix)) sent.delete(k) },
    watch(owner, pin, mode) { watches.set(owner, { pin, mode }) },
    unwatch(owner) { watches.delete(owner) },
    value(owner) {
      const w = watches.get(owner)
      return w ? (pinValues.get(w.pin) ?? null) : null
    },
    readError(owner) { return readErrors.get(owner) ?? '' },
    datastreamValue(name) { return pushed.get(name) },
    claim(module, owner) {
      const by = claims.get(module)
      if (by && by !== owner) return `another node already drives this board's ${module} (the firmware has one)`
      claims.set(module, owner)
      return null
    },
    release(owner) { for (const [m, o] of [...claims]) if (o === owner) claims.delete(m) },
    describe: (e) => String((e as Error)?.message ?? e),
    setOutput() {}, setInput() {}, setServo() {}, setPixels() {},
    async close() { b.status = 'closed' },
    async flush() { for (let i = 0; i < 6; i++) { await queue; await new Promise((r) => setTimeout(r, 0)) } },
  }
  return b
}

/**
 * A fake conduyt-js module class: every method call is logged as "name.method args" into `log`
 * and returns what `reads[method]` gives (a value, or a function of the arguments).
 */
export function fakeModule(name: string, log: string[], reads: Record<string, unknown> = {}): new (d: unknown) => unknown {
  return new Proxy(class {}, {
    construct: () =>
      new Proxy({}, {
        get: (_t, method: string) => async (...args: unknown[]) => {
          const shown = args.map((a) => (typeof a === 'function' ? 'fn' : JSON.stringify(a))).join(' ')
          log.push(`${name}.${method}${shown ? ' ' + shown : ''}`)
          const r = reads[method]
          return typeof r === 'function' ? (r as (...a: unknown[]) => unknown)(...args) : r
        },
      }),
  }) as unknown as new (d: unknown) => unknown
}
