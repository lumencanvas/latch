import { describe, it, expect, vi, beforeEach } from 'vitest'

type FakeClient = { connected: boolean; close: ReturnType<typeof vi.fn>; drop: (reason?: string) => void }
const h = vi.hoisted(() => ({ clients: [] as FakeClient[] }))

vi.mock('@clasp-to/core', () => {
  class ClaspBuilder {
    constructor(public url: string) {}
    name() { return this }
    reconnect() { return this }
    token() { return this }
    async connect() {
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
  beforeEach(() => { h.clients.length = 0 })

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
