/**
 * Every message counts (E1) on MQTT: a burst between two frames isn't lost, and a repeat is seen.
 * The adapter is a stand-in whose message listener the test calls, as a broker would.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ listener: null as null | ((m: { topic?: string; data: unknown }) => void) }))
vi.mock('@/stores/connections', () => {
  const adapter = {
    protocol: 'mqtt',
    status: 'connected',
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    publish: vi.fn(),
    onMessage: vi.fn((fn: (m: { topic?: string; data: unknown }) => void) => {
      h.listener = fn
      return () => {}
    }),
  }
  const store = { getAdapter: () => adapter, connect: vi.fn(() => Promise.resolve()) }
  return { useConnectionsStore: () => store }
})

import { mqttExecutor, disposeAllMqttNodes } from '@latch/engine-ts/executors/mqtt'
import { createExecutionContext } from '@/engine/ExecutionEngine'

async function frame(nodeId: string, deliver: 'latest' | 'every') {
  const ctx = createExecutionContext({
    nodeId,
    inputs: new Map(),
    controls: new Map<string, unknown>([['connectionId', 'conn-1'], ['topic', 'sensors/#'], ['qos', 0], ['deliver', deliver]]),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    definition: { inputs: [], outputs: [], controls: [] } as any,
    deltaTime: 16,
    totalTime: 0,
    frameCount: 0,
  })
  return (await mqttExecutor(ctx)) as Map<string, unknown>
}

const send = (data: unknown, topic = 'sensors/door') => h.listener!({ topic, data })

beforeEach(() => {
  disposeAllMqttNodes()
  h.listener = null
})

describe('MQTT, every message counts', () => {
  it('Latest: the newest of a burst, the whole batch, and a pulse for a repeated value', async () => {
    await frame('m1', 'latest')
    send(1)
    send(2)
    send(3, 'sensors/window')
    let out = await frame('m1', 'latest')
    expect(out.get('message')).toBe(3)
    expect(out.get('topic')).toBe('sensors/window')
    expect(out.get('messages')).toEqual([1, 2, 3])
    expect(out.get('received')).toBe(true)
    expect((await frame('m1', 'latest')).get('received')).toBe(false)
    send(3, 'sensors/window') // the same again
    out = await frame('m1', 'latest')
    expect(out.get('received')).toBe(true)
  })

  it('Every message: a burst of 100 door events comes out as 100 messages, in order', async () => {
    await frame('m2', 'every')
    for (let i = 0; i < 100; i++) send({ open: i % 2 === 0, n: i })
    const seen: number[] = []
    for (let f = 0; f < 220; f++) { // one every other frame
      const out = await frame('m2', 'every')
      if (out.get('received')) seen.push((out.get('message') as { n: number }).n)
    }
    expect(seen).toEqual(Array.from({ length: 100 }, (_, i) => i))
    expect((await frame('m2', 'every')).get('dropped')).toBe(0)
  })
})
