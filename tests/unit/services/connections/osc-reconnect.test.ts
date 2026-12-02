import { describe, it, expect, vi } from 'vitest'

type Handler = (...a: unknown[]) => void
const h = vi.hoisted(() => ({ clients: [] as Array<{ host: string; sent: unknown[]; status(): number }> }))
vi.mock('osc-js', () => {
  class FakeOsc {
    static STATUS = { IS_OPEN: 1 }
    static WebsocketClientPlugin = class {
      constructor(public o: { host: string; port: number }) {}
    }
    static Message = class {
      args: unknown[]
      constructor(public address: string, ...args: unknown[]) {
        this.args = args
      }
    }
    handlers = new Map<string, Handler[]>()
    st = 0
    sent: unknown[] = []
    host: string
    constructor(opts: { plugin: { o: { host: string } } }) {
      this.host = opts.plugin.o.host
      h.clients.push(this)
    }
    on(ev: string, fn: Handler) {
      this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn])
    }
    emit(ev: string) {
      for (const fn of this.handlers.get(ev) ?? []) fn()
    }
    open() {
      setTimeout(() => {
        this.st = 1
        this.emit('open')
      }, 0)
    }
    // Like osc-js: `close` is reported later, from the socket's onclose.
    close() {
      this.st = 3
      setTimeout(() => this.emit('close'), 5)
    }
    status() {
      return this.st
    }
    send(m: unknown) {
      this.sent.push(m)
    }
  }
  return { default: FakeOsc }
})

import { ConnectionManagerImpl } from '@/services/connections/ConnectionManager'
import { oscConnectionType } from '@/services/connections/adapters/OscAdapter'
import type { BaseConnectionConfig, ConnectionTypeDefinition } from '@/services/connections/types'

describe('OSC: editing a live connection', () => {
  it("reconnects to the new host and keeps that client when the old one's close arrives late", async () => {
    const m = new ConnectionManagerImpl()
    m.registerType(oscConnectionType as unknown as ConnectionTypeDefinition<BaseConnectionConfig>)
    m.addConnection({ id: 'o', protocol: 'osc', name: 'OSC', host: 'old.test', port: 8080, autoConnect: false, autoReconnect: false, reconnectDelay: 1000, maxReconnectAttempts: 0 } as unknown as BaseConnectionConfig)
    await m.connect('o')
    m.updateConnection('o', { host: 'new.test' } as Partial<BaseConnectionConfig>)
    await vi.waitFor(() => expect(h.clients.at(-1)?.host).toBe('new.test'))
    await vi.waitFor(() => expect(h.clients.at(-1)?.status()).toBe(1))
    await new Promise((r) => setTimeout(r, 20)) // the old client's close has come in

    const adapter = m.getAdapter('o') as unknown as { sendMessage(a: string, ...x: unknown[]): void; status: string }
    expect(adapter.status).toBe('connected')
    adapter.sendMessage('/a', 1)
    expect(h.clients.at(-1)?.sent).toHaveLength(1)
    expect(h.clients).toHaveLength(2)
  })
})
