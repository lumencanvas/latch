import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ConnectionManagerImpl } from '@/services/connections/ConnectionManager'
import { websocketConnectionType } from '@/services/connections/adapters/WebSocketAdapter'
import { mqttConnectionType } from '@/services/connections/adapters/MqttAdapter'
import { oscConnectionType } from '@/services/connections/adapters/OscAdapter'
import { httpConnectionType } from '@/services/connections/adapters/HttpAdapter'
import { claspConnectionType } from '@/services/connections/adapters/ClaspAdapter'
import type { BaseConnectionConfig, ConnectionTypeDefinition } from '@/services/connections/types'

/** A WebSocket that opens on the next tick and records where it was pointed. */
class FakeSocket {
  static OPEN = 1
  static urls: string[] = []
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: unknown = null
  onerror: unknown = null
  onclose: unknown = null
  constructor(public url: string) {
    FakeSocket.urls.push(url)
    setTimeout(() => {
      this.readyState = 1
      this.onopen?.()
    }, 0)
  }
  close() {
    this.readyState = 3
  }
  send() {}
}

const base = { name: 'Test', autoConnect: false, autoReconnect: false, reconnectDelay: 1000, maxReconnectAttempts: 0 }

describe('edited connections apply without a reload (reconfigure)', () => {
  beforeEach(() => {
    FakeSocket.urls = []
    vi.stubGlobal('WebSocket', FakeSocket)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('WebSocket: the next connect, and the reconnect after editing a live one, use the new URL', async () => {
    const m = new ConnectionManagerImpl()
    m.registerType(websocketConnectionType)
    m.addConnection({ ...base, id: 'ws1', protocol: 'websocket', url: 'ws://old.test:1' } as BaseConnectionConfig)
    await m.connect('ws1')
    await m.disconnect('ws1')

    m.updateConnection('ws1', { url: 'ws://new.test:2' } as Partial<BaseConnectionConfig>)
    await m.connect('ws1')
    expect(FakeSocket.urls.at(-1)).toBe('ws://new.test:2')

    // Edited while connected: the manager reconnects, to the edited address.
    m.updateConnection('ws1', { url: 'ws://third.test:3' } as Partial<BaseConnectionConfig>)
    await vi.waitFor(() => expect(FakeSocket.urls.at(-1)).toBe('ws://third.test:3'))
    m.dispose?.()
  })

  it.each([
    ['MQTT', mqttConnectionType, 'mqttConfig', { host: 'old', port: 1 }, { host: 'new', port: 2 }],
    ['OSC', oscConnectionType, 'oscConfig', { host: 'old', port: 1 }, { host: 'new', port: 2 }],
    ['HTTP', httpConnectionType, 'httpConfig', { baseUrl: 'http://old' }, { baseUrl: 'http://new' }],
    ['CLASP', claspConnectionType, 'claspConfig', { url: 'ws://old' }, { url: 'ws://new' }],
  ] as const)('%s takes the edited settings', (_name, type, field, before, after) => {
    const t = type as unknown as ConnectionTypeDefinition<BaseConnectionConfig>
    const adapter = t.createAdapter({ ...base, id: 'c', protocol: t.id, ...before } as unknown as BaseConnectionConfig)
    adapter.reconfigure!({ ...base, id: 'c', protocol: t.id, ...after } as unknown as BaseConnectionConfig)
    const a = adapter as unknown as Record<string, Record<string, unknown>>
    expect(a[field]).toMatchObject(after)
    expect(a.config).toMatchObject(after)
    adapter.dispose()
  })
})
