/**
 * Every message counts (E1) on OSC, WebSocket and Serial: bursts between frames aren't lost.
 * (MQTT: executors/mqtt-inbox.test.ts; CLASP Subscribe: executors/clasp-reconnect.test.ts.)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ wsListener: null as null | ((m: { data: unknown }) => void) }))
vi.mock('@/stores/connections', () => {
  const adapter = {
    protocol: 'websocket',
    status: 'connected',
    send: vi.fn(),
    onMessage: vi.fn((fn: (m: { data: unknown }) => void) => {
      h.wsListener = fn
      return () => {}
    }),
  }
  const store = { getAdapter: () => adapter, connect: vi.fn(() => Promise.resolve()) }
  return { useConnectionsStore: () => store }
})

import oscNode from '@latch/engine-ts/nodes/connectivity/osc'
import { takeLines } from '@latch/engine-ts/nodes/connectivity/serial'
import { encodeOSCMessage, disposeConnectivityNode } from '@latch/engine-ts/shared/connectivity/shared'
import { websocketExecutor } from '@latch/engine-ts/executors/websocket'
import { createExecutionContext, type ExecutionContext } from '@/engine/ExecutionEngine'

function ctx(nodeId: string, controls: Record<string, unknown>): ExecutionContext {
  return createExecutionContext({
    nodeId,
    inputs: new Map(),
    controls: new Map(Object.entries(controls)),
    definition: { inputs: [], outputs: [], controls: [] } as unknown as ExecutionContext['definition'],
    deltaTime: 16,
    totalTime: 0,
    frameCount: 0,
  })
}

class FakeWS {
  static OPEN = 1
  static instances: FakeWS[] = []
  readyState = 0
  binaryType = ''
  onopen: (() => void) | null = null
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null
  onerror: unknown = null
  onclose: unknown = null
  constructor(public url: string) { FakeWS.instances.push(this) }
  send() {}
  close() {}
}

beforeEach(() => {
  FakeWS.instances = []
  vi.stubGlobal('WebSocket', FakeWS)
})

describe('OSC, every message counts', () => {
  it('a burst of fader moves within one frame comes out one at a time, in order', async () => {
    disposeConnectivityNode('osc-e1')
    const controls = { host: 'h', port: 1, address: '/fader', connect: true, deliver: 'every' }
    await oscNode.executor(ctx('osc-e1', controls))
    const ws = FakeWS.instances[0]
    for (let i = 0; i < 20; i++) {
      const bytes = encodeOSCMessage('/fader', [i / 10])
      ws.onmessage!({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer })
    }
    const seen: number[] = []
    for (let f = 0; f < 45; f++) { // one every other frame
      const out = (await oscNode.executor(ctx('osc-e1', controls))) as Map<string, unknown>
      if (out.get('received')) seen.push(out.get('value') as number)
    }
    expect(seen.map((v) => Math.round(v * 10))).toEqual(Array.from({ length: 20 }, (_, i) => i))
  })
})

describe('WebSocket, every message counts', () => {
  it('Latest pulses for a repeated message; Every message gives each in turn', async () => {
    const run = (deliver: string) => websocketExecutor(ctx('ws-e1', { connectionId: 'c', deliver })) as Promise<Map<string, unknown>>
    await run('latest')
    h.wsListener!({ data: 'ping' })
    expect((await run('latest')).get('received')).toBe(true)
    h.wsListener!({ data: 'ping' }) // the same text again
    expect((await run('latest')).get('received')).toBe(false) // the low frame after a pulse: it waits
    expect((await run('latest')).get('received')).toBe(true)
    for (const d of ['a', 'b', 'c']) h.wsListener!({ data: d })
    const seen: unknown[] = []
    for (let f = 0; f < 8; f++) {
      const out = await run('every')
      if (out.get('received')) seen.push(out.get('message'))
    }
    expect(seen).toEqual(['a', 'b', 'c'])
  })
})

describe('Serial lines', () => {
  it('every complete line, CRLF or LF, and the unfinished rest kept for the next chunk', () => {
    expect(takeLines('12\r\n13\n14\n1')).toEqual({ lines: ['12', '13', '14'], rest: '1' })
    expect(takeLines('no end yet')).toEqual({ lines: [], rest: 'no end yet' })
    const a = takeLines('5\n6')
    expect(takeLines(a.rest + '7\n')).toEqual({ lines: ['67'], rest: '' })
  })
})
