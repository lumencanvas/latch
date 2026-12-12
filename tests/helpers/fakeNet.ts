/**
 * A scripted network, for recording network nodes (tests/unit/vectors/net.test.ts, and the grid
 * for nodes that open their own sockets). It stands in for the connections store, so a node's
 * `ctx.connection()` (engine/connection.ts) finds the connections a story declares, and for
 * `fetch` and `WebSocket`. It logs both sides of the traffic: what happened before a frame (a
 * connection's state, messages arriving, publishes settling, fetches answering, a socket's
 * events) and what the node did during it (dials, subscribes, listeners, publishes, sends,
 * fetches, requests, sockets opened, sent on and closed). The vector recorder takes both into the
 * frame it records (`net`); the native replay plays the first and checks the second.
 *
 * Kept on globalThis (`__latchNet`) while installed, so the recorder needs no import of it.
 */
import type { NetCall, NetEvent } from './vectorFormat'

type Status = NonNullable<Extract<NetEvent, { conn: string }>['status']>
type Listener = (message: { topic?: string; data: unknown }) => void

interface Conn {
  id: string
  protocol: string
  status: Status
  canConnect: boolean
  listeners: Map<number, Listener>
  /** The adapter the store hands out: one object per connection, as the store's are. */
  adapter: object
  /** The rest of its config (`ConnectionConfig`), as the store lists it: what CLASP nodes read. */
  config: Record<string, unknown>
}

/** A node's own socket as the fake keeps it: its state and the handlers the node set. */
export interface FakeSocket {
  readyState: number
  binaryType: string
  onopen: ((e: object) => void) | null
  onmessage: ((e: { data: ArrayBuffer }) => void) | null
  onerror: ((e: object) => void) | null
  onclose: ((e: object) => void) | null
}

/** An event handler, as the browser runs one: what it throws is reported, not passed on. */
const handle = (f: () => void): void => {
  try {
    f()
  } catch {
    // The browser logs it to the console; the socket carries on.
  }
}

export class FakeNet {
  private conns = new Map<string, Conn>()
  private publishes: Array<{ resolve: () => void; reject: (e: Error) => void }> = []
  private fetches: Array<{ resolve: (r: unknown) => void; reject: (e: unknown) => void }> = []
  private answers: Array<{ resolve: (data: unknown) => void; reject: (e: Error) => void }> = []
  private nextListener = 0
  private sockets: FakeSocket[] = []
  /**
   * True while a node runs (the recorder notes its clock readings then); otherwise the fake logs
   * the readings its events cause, as `{ dateNow }`.
   */
  framing = false
  /** Events to play when socket n is made (`{ when, then }`). */
  private plans = new Map<number, NetEvent[]>()
  private before: NetEvent[] = []
  private calls: NetCall[] = []
  /** Calls the recorder already took, since the last reset. */
  private taken: NetCall[] = []

  /** What `useConnectionsStore()` returns while the fake is installed. */
  readonly store = ((net: FakeNet) => ({
    getAdapter: (id: string) => net.conns.get(id)?.adapter,
    get connections() {
      return [...net.conns.values()].map((c) => ({ ...c.config, id: c.id, protocol: c.protocol }))
    },
    connect: (id: string) => {
      net.calls.push(['dial', id])
      return Promise.resolve()
    },
  }))(this)

  /** Apply a story's events before a frame, then let settled publishes' callbacks run. */
  async apply(events: NetEvent[]): Promise<void> {
    for (const e of events) {
      if ('dateNow' in e) throw new Error('story: clock readings are logged by the fake, not scripted')
      this.before.push(e)
      this.clocked(() => this.act(e))
    }
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }

  /** One event, logged or not. */
  private act(e: NetEvent): void {
    if ('when' in e) {
      if (e.when < this.sockets.length) throw new Error(`story: socket ${e.when} is already made`)
      this.plans.set(e.when, e.then)
    } else if ('conn' in e) this.upsert(e)
    else if ('drop' in e) this.conns.delete(e.drop)
    else if ('arrive' in e) {
      const c = this.conns.get(e.arrive)
      if (!c) throw new Error(`story: no connection ${e.arrive}`)
      const message = 'topic' in e ? { topic: e.topic, data: e.data } : { data: e.data }
      for (const listener of [...c.listeners.values()]) listener(message)
    } else if ('respond' in e) {
      const { status, contentType, body } = e
      this.pendingFetch(e.respond).resolve({
        ok: status >= 200 && status <= 299,
        status,
        headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? (contentType ?? null) : null) },
        json: async () => JSON.parse(body),
        text: async () => body,
      })
    } else if ('fail' in e) {
      this.pendingFetch(e.fail).reject(new TypeError(e.error))
    } else if ('sockOpen' in e) {
      const s = this.socket(e.sockOpen)
      s.readyState = 1
      handle(() => s.onopen?.({}))
    } else if ('sockMessage' in e) {
      handle(() => this.socket(e.sockMessage).onmessage?.({ data: new Uint8Array(e.bytes).buffer }))
    } else if ('sockError' in e) {
      const s = this.socket(e.sockError)
      s.readyState = 3
      handle(() => s.onerror?.({}))
    } else if ('sockClose' in e) {
      const s = this.socket(e.sockClose)
      s.readyState = 3
      handle(() => s.onclose?.({}))
    } else if ('abort' in e) {
      throw new Error('story: aborts are logged by the fake, not scripted')
    } else if ('answer' in e) {
      this.pendingAnswer(e.answer).resolve(e.data)
    } else if ('refuse' in e) {
      this.pendingAnswer(e.refuse).reject(new Error(e.error))
    } else if ('dateNow' in e) {
      // A reading the fake logged; replayed natively, nothing to do here.
    } else {
      const p = this.publishes[e.settle]
      if (!p) throw new Error(`story: no publish ${e.settle}`)
      if (e.error === undefined) p.resolve()
      else p.reject(new Error(e.error))
    }
  }

  /** Run `fn`, logging the `Date.now()` readings it causes when no node is running. */
  private clocked<T>(fn: () => T): T {
    if (this.framing) return fn()
    const now = Date.now
    Date.now = () => {
      const t = now()
      this.before.push({ dateNow: t })
      return t
    }
    try {
      return fn()
    } finally {
      Date.now = now
    }
  }

  /** A socket was made: play its plan, if the story has one, as soon as its maker returns. */
  private made(n: number): void {
    const plan = this.plans.get(n)
    if (!plan) return
    this.plans.delete(n)
    queueMicrotask(() => this.clocked(() => {
      for (const e of plan) this.act(e)
    }))
  }

  private socket(n: number): FakeSocket {
    const s = this.sockets[n]
    if (!s) throw new Error(`story: no socket ${n}`)
    return s
  }

  /**
   * What `WebSocket` is while the fake is installed, for nodes that open their own (OSC). A URL
   * that doesn't parse throws as Chrome's constructor does; otherwise the socket waits, connecting,
   * for the story's events.
   */
  readonly WebSocket = ((net: FakeNet) =>
    class implements FakeSocket {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSING = 2
      static readonly CLOSED = 3
      readyState = 0
      binaryType = 'blob'
      onopen: FakeSocket['onopen'] = null
      onmessage: FakeSocket['onmessage'] = null
      onerror: FakeSocket['onerror'] = null
      onclose: FakeSocket['onclose'] = null
      private readonly n: number
      constructor(url: string, protocols?: string | string[]) {
        try {
          new URL(url)
        } catch {
          throw new SyntaxError(`Failed to construct 'WebSocket': The URL '${url}' is invalid.`)
        }
        this.n = net.sockets.length
        net.sockets.push(this)
        net.calls.push(protocols === undefined ? ['socket', url, this.n] : ['socket', url, this.n, protocols])
        net.made(this.n)
      }
      send(data: Uint8Array): void {
        net.calls.push(['socketSend', this.n, Array.from(data)])
      }
      close(): void {
        net.calls.push(['socketClose', this.n])
      }
    })(this)

  private pendingFetch(n: number) {
    const f = this.fetches[n]
    if (!f) throw new Error(`story: no fetch ${n}`)
    return f
  }

  private pendingAnswer(n: number) {
    const a = this.answers[n]
    if (!a) throw new Error(`story: no request ${n}`)
    return a
  }

  /**
   * What `fetch` is while the fake is installed: logs the call and waits for the story. An abort
   * (the node's timeout, on the story's fake timers) is logged as happening before the frame that
   * sees it, and rejects as fetch does.
   */
  readonly fetch = (url: unknown, init?: { method?: unknown; headers?: unknown; body?: unknown; signal?: AbortSignal }): Promise<unknown> => {
    const n = this.fetches.length
    this.calls.push(['fetch', url, init?.method, init?.headers, init?.body, n])
    return new Promise((resolve, reject) => {
      this.fetches.push({ resolve, reject })
      init?.signal?.addEventListener('abort', () => {
        this.before.push({ abort: n })
        reject(new DOMException('This operation was aborted', 'AbortError'))
      })
    })
  }

  /** The traffic since the last take: the recorder's, once a frame. */
  take(): { before: NetEvent[]; calls: NetCall[] } {
    const out = { before: this.before, calls: this.calls }
    this.taken.push(...this.calls)
    this.before = []
    this.calls = []
    return out
  }

  /** Every call since the last reset, whether the recorder took them or not: for a test's checks. */
  history(): NetCall[] {
    return [...this.taken, ...this.calls]
  }

  /** Socket `n`, for what can't be scripted (a text frame: the recorder keeps bytes only). */
  openedSocket(n: number): FakeSocket | undefined {
    return this.sockets[n]
  }

  /** A fresh network for the next case: no connections, numbering from 0, empty logs. */
  reset(): void {
    this.conns.clear()
    this.publishes = []
    this.fetches = []
    this.answers = []
    this.sockets = []
    this.plans.clear()
    this.nextListener = 0
    this.before = []
    this.calls = []
    this.taken = []
  }

  private upsert(e: Extract<NetEvent, { conn: string }>): void {
    let c = this.conns.get(e.conn)
    if (!c) {
      c = { id: e.conn, protocol: 'mqtt', status: 'disconnected', canConnect: true, listeners: new Map(), adapter: {}, config: {} }
      c.adapter = this.adapter(c)
      this.conns.set(e.conn, c)
    }
    if (e.protocol !== undefined) c.protocol = e.protocol
    if (e.status !== undefined) c.status = e.status
    if (e.canConnect !== undefined) c.canConnect = e.canConnect
    if (e.config !== undefined) c.config = e.config
  }

  /** The adapter surface the handles forward to (services/connections/ConnectionHandle.ts). */
  private adapter(c: Conn): object {
    const calls = (): NetCall[] => this.calls
    return {
      get protocol() {
        return c.protocol
      },
      get status() {
        return c.status
      },
      canConnect: () => c.canConnect,
      onStatusChange: () => () => {},
      subscribe: (topic: unknown, qos: unknown) => {
        calls().push(['subscribe', c.id, topic, qos])
      },
      unsubscribe: (topic: unknown) => {
        calls().push(['unsubscribe', c.id, topic])
      },
      onMessage: (listener: Listener) => {
        const n = this.nextListener++
        c.listeners.set(n, listener)
        calls().push(['listen', c.id, n])
        return () => {
          calls().push(['unlisten', c.id, n])
          c.listeners.delete(n)
        }
      },
      send: (data: unknown) => {
        calls().push(['send', c.id, data])
        return Promise.resolve()
      },
      request: (opts: { method?: unknown; path?: unknown; headers?: unknown; body?: unknown }) => {
        const n = this.answers.length
        calls().push(['request', c.id, opts.method, opts.path, opts.headers, opts.body, n])
        return new Promise((resolve, reject) => this.answers.push({ resolve, reject }))
      },
      executeTemplate: (templateId: unknown, params: unknown, opts?: unknown) => {
        const n = this.answers.length
        calls().push(['template', c.id, templateId, params, opts, n])
        return new Promise((resolve, reject) => this.answers.push({ resolve, reject }))
      },
      publish: (topic: unknown, data: unknown, opts?: { qos?: unknown }) => {
        const n = this.publishes.length
        calls().push(['publish', c.id, topic, data, opts?.qos, n])
        return new Promise<void>((resolve, reject) => this.publishes.push({ resolve, reject }))
      },
    }
  }
}

/** Install a fake network the recorder can find. */
export function installFakeNet(): FakeNet {
  const net = new FakeNet()
  ;(globalThis as { __latchNet?: FakeNet }).__latchNet = net
  return net
}
