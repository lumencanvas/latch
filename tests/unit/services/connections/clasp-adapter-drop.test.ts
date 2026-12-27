import { describe, it, expect, vi, beforeEach } from 'vitest'

type FakeClient = { connected: boolean; close: ReturnType<typeof vi.fn>; drop: (reason?: string) => void }
const h = vi.hoisted(() => ({ clients: [] as FakeClient[], refusals: [] as string[], attempts: 0 }))

vi.mock('@clasp-to/core', () => {
  class ClaspBuilder {
    constructor(public url: string) {}
    name() { return this }
    reconnect() { return this }
    token() { return this }
    async connect() {
      h.attempts++
      const refusal = h.refusals.shift()
      if (refusal) throw new Error(refusal)
      const listeners: Array<(reason?: string) => void> = []
      const c = {
        connected: true,
        on: vi.fn(() => vi.fn()),
        emit: vi.fn(),
        onDisconnect: (cb: (reason?: string) => void) => listeners.push(cb),
        // Like the real client: close() ends in the socket's onclose, which runs the listeners.
        close: vi.fn(() => { c.connected = false; listeners.forEach((cb) => cb('')) }),
        drop: (reason?: string) => { c.connected = false; listeners.forEach((cb) => cb(reason)) },
      }
      h.clients.push(c)
      return c
    }
  }
  return { ClaspBuilder, Clasp: class {} }
})

import { ClaspAdapterImpl, claspConnectionType } from '@/services/connections/adapters/ClaspAdapter'
import type { ClaspConnectionConfig } from '@/services/connections/types'

const adapter = (autoReconnect = false) =>
  new ClaspAdapterImpl({
    ...claspConnectionType.defaultConfig,
    id: 'cl',
    name: 'cl',
    protocol: 'clasp',
    url: 'wss://relay.example',
    autoReconnect,
    reconnectDelay: 10,
  } as ClaspConnectionConfig)

describe('CLASP adapter: a relay dropping the link', () => {
  beforeEach(() => { h.clients.length = 0; h.refusals.length = 0; h.attempts = 0 })

  it('stops showing connected', async () => {
    const a = adapter()
    await a.connect()
    expect(a.status).toBe('connected')
    h.clients[0].drop('relay restarting')
    expect(a.status).toBe('error')
  })

  it('reconnects when auto-reconnect is on', async () => {
    const a = adapter(true)
    await a.connect()
    h.clients[0].drop()
    await vi.waitFor(() => expect(a.status).toBe('connected'))
    expect(h.clients).toHaveLength(2)
  })

  it('takes a deliberate disconnect as a disconnect, not a drop', async () => {
    const a = adapter(true)
    await a.connect()
    await a.disconnect()
    expect(a.status).toBe('disconnected')
    await new Promise((r) => setTimeout(r, 50))
    expect(h.clients).toHaveLength(1) // no reconnect
  })
})

describe('CLASP adapter: a token the relay refuses', () => {
  beforeEach(() => { h.clients.length = 0; h.refusals.length = 0; h.attempts = 0 })

  it('stops reconnecting and shows why', async () => {
    const a = adapter(true)
    await a.connect()
    h.refusals.push('CLASP error 302: Token expired')
    h.clients[0].drop()
    await vi.waitFor(() => expect(h.attempts).toBe(2))
    await new Promise((r) => setTimeout(r, 100))
    expect(h.attempts).toBe(2) // refused once, not tried again
    expect(a.status).toBe('error')
  })

  it('keeps trying after other failures', async () => {
    const a = adapter(true)
    await a.connect()
    h.refusals.push('WebSocket error')
    h.clients[0].drop()
    await vi.waitFor(() => expect(a.status).toBe('connected'))
    expect(h.attempts).toBe(3)
  })
})
