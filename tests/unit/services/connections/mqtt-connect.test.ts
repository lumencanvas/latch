import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'

class FakeClient extends EventEmitter {
  connected = false
  // Like mqtt.js: the stream's close is emitted before end() calls back.
  end = vi.fn((_force?: boolean, _opts?: object, cb?: () => void) => {
    this.connected = false
    this.emit('close')
    queueMicrotask(() => cb?.())
  })
  subscribe = vi.fn()
  publish = vi.fn()
}
const clients: FakeClient[] = []
vi.mock('mqtt', () => ({
  default: {
    connect: vi.fn(() => {
      const c = new FakeClient()
      clients.push(c)
      return c
    }),
  },
}))

import mqtt from 'mqtt'
import { MqttAdapterImpl, mqttConnectionType } from '@/services/connections/adapters/MqttAdapter'
import type { MqttConnectionConfig } from '@/services/connections/types'

function adapter(over: Partial<MqttConnectionConfig> = {}) {
  return new MqttAdapterImpl({
    ...mqttConnectionType.defaultConfig,
    id: 'mq',
    name: 'mq',
    protocol: 'mqtt',
    autoReconnect: false,
    ...over,
  } as MqttConnectionConfig)
}

describe('MQTT connect', () => {
  beforeEach(() => {
    clients.length = 0
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fails, not hangs, when the socket closes before the broker accepts (refused WebSocket)', async () => {
    const a = adapter()
    const connecting = a.connect()
    clients[0].emit('close') // what mqtt.js emits in the browser for a refused ws:// URL
    await expect(connecting).rejects.toThrow(/closed before the broker accepted/)
    expect(a.status).toBe('error')
  })

  it('still connects normally, and a later close (broker gone) is a lost connection', async () => {
    const a = adapter()
    const connecting = a.connect()
    clients[0].emit('connect')
    await connecting
    expect(a.status).toBe('connected')
    clients[0].emit('close')
    expect(a.status).toBe('error') // autoReconnect off: connectable again, so a node can re-dial
  })

  it('sends a Last Will without Node\'s Buffer (the browser has none)', async () => {
    vi.stubGlobal('Buffer', undefined)
    const a = adapter({ will: { topic: 'latch/status', payload: 'offline', qos: 1, retain: true } })
    const connecting = a.connect()
    clients[0].emit('connect')
    await connecting
    const opts = vi.mocked(mqtt.connect).mock.calls.at(-1)![1]!
    expect(opts.will).toEqual({ topic: 'latch/status', payload: 'offline', qos: 1, retain: true })
  })

  it('rejects a publish the client refuses (MQTT 5 broker limits), and resolves one it sends', async () => {
    const a = adapter()
    const connecting = a.connect()
    clients[0].connected = true
    clients[0].emit('connect')
    await connecting
    const refused = a.publish('t', { big: true })
    ;(clients[0].publish.mock.calls[0][3] as (err?: Error) => void)(new Error('Packet size exceeds the maximum'))
    await expect(refused).rejects.toThrow('Packet size exceeds the maximum')
    const sent = a.publish('t', 1)
    ;(clients[0].publish.mock.calls[1][3] as (err?: Error) => void)(undefined)
    await expect(sent).resolves.toBeUndefined()
  })

  it('a Disconnect sticks: no reconnect, and it can connect again', async () => {
    vi.useFakeTimers()
    try {
      const a = adapter({ autoReconnect: true, reconnectDelay: 100 })
      const connecting = a.connect()
      clients[0].connected = true
      clients[0].emit('connect')
      await connecting
      await a.disconnect()
      expect(a.status).toBe('disconnected')
      await vi.advanceTimersByTimeAsync(5000)
      expect(clients).toHaveLength(1) // nothing re-dialled
      const again = a.connect()
      clients[1].emit('connect')
      await again
      expect(a.status).toBe('connected')
    } finally {
      vi.useRealTimers()
    }
  })
})
