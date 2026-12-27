/**
 * A Stop that lands while a CLASP node is waiting for its executor module must leave nothing
 * running. Chrome lets queued tasks (a click on Stop included) run before even an already-loaded
 * module's `import()` resolves, and the CLASP nodes imported their module on every call. The
 * executor then ran after the teardown and made a fresh connection that kept reconnecting with
 * the flow stopped, until the page was reloaded (seen in Chrome, 2026-12-04).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  clients: [] as Array<{ connected: boolean; close: () => void }>,
  /** When set, connect() waits for it: a handshake still on its way. */
  gate: null as Promise<void> | null,
}))

vi.mock('@clasp-to/core', () => {
  class ClaspBuilder {
    constructor(public url: string) {}
    name() { return this }
    reconnect() { return this }
    token() { return this }
    async connect() {
      if (h.gate) await h.gate
      const c = {
        connected: true,
        session: 's',
        close: () => { c.connected = false },
        onDisconnect: () => {},
        onError: () => {},
        on: () => () => {},
        set: () => {},
        stream: () => {},
      }
      h.clients.push(c)
      return c
    }
  }
  return { ClaspBuilder, Clasp: class {} }
})
vi.mock('@/stores/connections', () => ({ useConnectionsStore: () => ({ connections: [] }) }))

import { collectedLifecycles } from '@/engine/nodeState'
import { getClaspConnectionStatus } from '@latch/engine-ts/executors/claspRuntime'
import connectionNode from '@latch/engine-ts/nodes/clasp/clasp-connection'
import videoSendNode from '@latch/engine-ts/nodes/clasp/clasp-video-send'
import type { ExecutionContext } from '@/engine/ExecutionEngine'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** What the engine's Stop does for CLASP. */
const stop = () => { for (const l of collectedLifecycles()) if (l.label === 'clasp') l.disposeAll() }
const run = () => connectionNode.executor!({
  nodeId: 'conn',
  inputs: new Map(),
  controls: new Map<string, unknown>([['connectionId', 'c1'], ['url', 'ws://x'], ['reconnectDelay', 1]]),
  definition: { controls: [] } as unknown as ExecutionContext['definition'],
  deltaTime: 0,
  totalTime: 0,
  frameCount: 0,
} as ExecutionContext)
const live = () => h.clients.filter((c) => c.connected).length

beforeEach(() => { stop(); h.clients.length = 0; h.gate = null; vi.unstubAllGlobals() })

describe('CLASP and a Stop between frames', () => {
  it('a first call that loads the module across a Stop starts nothing', async () => {
    const pending = run()
    stop()
    await pending
    await sleep(5)
    expect(getClaspConnectionStatus().size).toBe(0)
    expect(live()).toBe(0)
  })

  it('once loaded, a call starts at once, so a Stop right after it tears down what it began', async () => {
    await run()
    expect(live()).toBe(1)
    stop()
    expect(live()).toBe(0)
    const pending = run() // the next run's frame; Stop is clicked before it settles
    stop()
    await pending
    await sleep(5)
    expect(getClaspConnectionStatus().size).toBe(0)
    expect(live()).toBe(0)
  })

  it('Video Send: a Stop while its own send client connects closes that client and starts nothing', async () => {
    await run()
    const encoders: unknown[] = []
    vi.stubGlobal('VideoEncoder', class {
      state = 'unconfigured'
      encodeQueueSize = 0
      constructor() { encoders.push(this) }
      configure() { this.state = 'configured' }
      close() { this.state = 'closed' }
      encode() {}
      static async isConfigSupported() { return { supported: true } }
    })
    let connected!: () => void
    h.gate = new Promise<void>((r) => { connected = r })
    const intervals = vi.spyOn(globalThis, 'setInterval')
    const pending = videoSendNode.executor!({
      nodeId: 'send',
      inputs: new Map<string, unknown>([['texture', { image: {} }]]),
      controls: new Map<string, unknown>([['connectionId', 'c1'], ['autoStart', true]]),
      definition: { controls: [] } as unknown as ExecutionContext['definition'],
      deltaTime: 0,
      totalTime: 0,
      frameCount: 0,
    } as ExecutionContext)
    await sleep(5) // the send client's handshake is on its way
    stop()
    connected()
    await pending
    expect(live()).toBe(0)
    expect(encoders).toHaveLength(0)
    expect(intervals).not.toHaveBeenCalled()
    intervals.mockRestore()
  })
})
