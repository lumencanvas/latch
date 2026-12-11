/**
 * A scripted network, for recording network nodes (tests/unit/vectors/net.test.ts). It stands in
 * for the connections store, so a node's `ctx.connection()` (engine/connection.ts) finds the
 * connections a story declares, and it logs both sides of the traffic: what happened before a
 * frame (a connection's state, messages arriving, publishes settling) and what the node did
 * during it (dials, subscribes, listeners, publishes). The vector recorder takes both into the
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
}

export class FakeNet {
  private conns = new Map<string, Conn>()
  private publishes: Array<{ resolve: () => void; reject: (e: Error) => void }> = []
  private fetches: Array<{ resolve: (r: unknown) => void; reject: (e: unknown) => void }> = []
  private answers: Array<{ resolve: (data: unknown) => void; reject: (e: Error) => void }> = []
  private nextListener = 0
  private before: NetEvent[] = []
  private calls: NetCall[] = []

  /** What `useConnectionsStore()` returns while the fake is installed. */
  readonly store = {
    getAdapter: (id: string) => this.conns.get(id)?.adapter,
    connect: (id: string) => {
      this.calls.push(['dial', id])
      return Promise.resolve()
    },
  }

  /** Apply a story's events before a frame, then let settled publishes' callbacks run. */
  async apply(events: NetEvent[]): Promise<void> {
    for (const e of events) {
      this.before.push(e)
      if ('conn' in e) this.upsert(e)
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
      } else if ('abort' in e) {
        throw new Error('story: aborts are logged by the fake, not scripted')
      } else if ('answer' in e) {
        this.pendingAnswer(e.answer).resolve(e.data)
      } else if ('refuse' in e) {
        this.pendingAnswer(e.refuse).reject(new Error(e.error))
      } else {
        const p = this.publishes[e.settle]
        if (!p) throw new Error(`story: no publish ${e.settle}`)
        if (e.error === undefined) p.resolve()
        else p.reject(new Error(e.error))
      }
    }
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }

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
    this.before = []
    this.calls = []
    return out
  }

  /** A fresh network for the next case: no connections, numbering from 0, empty logs. */
  reset(): void {
    this.conns.clear()
    this.publishes = []
    this.fetches = []
    this.answers = []
    this.nextListener = 0
    this.before = []
    this.calls = []
  }

  private upsert(e: Extract<NetEvent, { conn: string }>): void {
    let c = this.conns.get(e.conn)
    if (!c) {
      c = { id: e.conn, protocol: 'mqtt', status: 'disconnected', canConnect: true, listeners: new Map(), adapter: {} }
      c.adapter = this.adapter(c)
      this.conns.set(e.conn, c)
    }
    if (e.protocol !== undefined) c.protocol = e.protocol
    if (e.status !== undefined) c.status = e.status
    if (e.canConnect !== undefined) c.canConnect = e.canConnect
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
