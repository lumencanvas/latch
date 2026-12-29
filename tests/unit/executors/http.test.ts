/**
 * Tests for HTTP Executor
 *
 * Tests HTTP request execution with timeout support, caching, and error handling.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Mock the connections store before importing the module
vi.mock('@/stores/connections', () => ({
  useConnectionsStore: vi.fn(() => ({
    getAdapter: vi.fn(() => null),
    connect: vi.fn(),
  })),
}))

// Import after mocking
import { httpExecutor, disposeHttpNode, disposeAllHttpNodes, gcHttpState } from '@latch/engine-ts/executors/http'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { collectedLifecycles } from '@/engine/nodeState'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'

// Helper to create mock execution context. These cases exercise the direct-fetch /
// no-connection paths only (the mocked store's getAdapter returns null), so
// ctx.connection() is never reached; the stub keeps the shape valid regardless.
function createMockContext(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  return {
    nodeId: 'test-http-node',
    nodeType: 'http-request',
    inputs: new Map(),
    controls: new Map(),
    totalTime: 0,
    deltaTime: 16,
    frame: 0,
    connection: () => null,
    ...overrides,
  } as unknown as ExecutionContext
}

/** Let a request running in the background settle (its fetch and body promises). */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

/**
 * The frame a rising trigger fires on returns at once, with Loading on: the request runs in the
 * background. Let it settle, then return the next frame's outputs, which show its result.
 */
async function fire(ctx: ExecutionContext): Promise<Map<string, unknown>> {
  ctx.inputs.set('trigger', true)
  const firing = httpExecutor(ctx)
  expect(firing).toBeInstanceOf(Map)
  expect((firing as Map<string, unknown>).get('loading')).toBe(true)
  await settle()
  ctx.inputs.set('trigger', false)
  return httpExecutor(ctx) as Map<string, unknown>
}

describe('HTTP Executor', () => {
  beforeEach(() => {
    disposeAllHttpNodes()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('Basic Functionality', () => {
    it('should return cached values when not triggered', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
          ['timeout', 30000],
        ]),
        inputs: new Map([
          ['trigger', false],
        ]),
      })

      const outputs = await httpExecutor(ctx)

      expect(outputs.get('response')).toBeNull()
      expect(outputs.get('status')).toBe(0)
      expect(outputs.get('loading')).toBe(false)
    })

    it('should require trigger to execute request', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      // Mock fetch - should be called
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ data: 'test' }),
      })
      global.fetch = mockFetch

      await httpExecutor(ctx)

      expect(mockFetch).toHaveBeenCalled()
    })

    it('fires on a NUMERIC trigger (the canonical TRIGGER=1 that Button/Interval/Trigger emit)', async () => {
      // Regression: the executor gated on `trigger === true`, so the numeric `1` produced by the
      // codebase's canonical trigger sources never fired the request. It must fire on isHigh().
      const ctx = createMockContext({
        controls: new Map([['url', 'https://api.example.com/data'], ['method', 'GET']]),
        inputs: new Map([['trigger', 1]]),
      })
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true, status: 200,
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ data: 'ok' }),
      })
      global.fetch = mockFetch

      await httpExecutor(ctx)
      expect(mockFetch).toHaveBeenCalled()
    })

    it('does NOT fire on a low numeric trigger (0)', async () => {
      const ctx = createMockContext({
        controls: new Map([['url', 'https://api.example.com/data'], ['method', 'GET']]),
        inputs: new Map([['trigger', 0]]),
      })
      const mockFetch = vi.fn()
      global.fetch = mockFetch

      const outputs = await httpExecutor(ctx)
      expect(mockFetch).not.toHaveBeenCalled()
      expect(outputs.get('status')).toBe(0)
    })
  })

  describe('Timeout Support', () => {
    it('should use default timeout of 30000ms when not specified', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      let capturedSignal: AbortSignal | undefined
      global.fetch = vi.fn().mockImplementation((_url, options) => {
        capturedSignal = options?.signal
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: () => Promise.resolve({}),
        })
      })

      await httpExecutor(ctx)

      expect(capturedSignal).toBeDefined()
    })

    it('should use custom timeout from controls', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
          ['timeout', 5000],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      // Create a slow request that we can abort
      global.fetch = vi.fn().mockImplementation((_url, options) => {
        // Return a promise that won't resolve immediately
        return new Promise((resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted')
            error.name = 'AbortError'
            reject(error)
          })
          // Never resolves naturally - only through abort
        })
      })

      httpExecutor(ctx)

      // Advance time to trigger timeout
      await vi.advanceTimersByTimeAsync(5000)
      await settle()

      ctx.inputs.set('trigger', false)
      const outputs = httpExecutor(ctx) as Map<string, unknown>

      expect(outputs.get('error')).toContain('timeout')
      expect(outputs.get('status')).toBe(0)
    })

    it('should return timeout error message with duration', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
          ['timeout', 1000],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      global.fetch = vi.fn().mockImplementation((_url, options) => {
        return new Promise((resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted')
            error.name = 'AbortError'
            reject(error)
          })
        })
      })

      httpExecutor(ctx)
      await vi.advanceTimersByTimeAsync(1000)
      await settle()
      ctx.inputs.set('trigger', false)
      const outputs = httpExecutor(ctx) as Map<string, unknown>

      expect(outputs.get('error')).toBe('Request timeout after 1000ms')
    })

    it('should clear timeout on successful response', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
          ['timeout', 30000],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ success: true }),
      })

      const outputs = await fire(ctx)

      expect(outputs.get('error')).toBeNull()
      expect(outputs.get('status')).toBe(200)
      expect(outputs.get('response')).toEqual({ success: true })
    })

    it('should clear timeout on error response', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
          ['timeout', 30000],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      global.fetch = vi.fn().mockRejectedValue(new Error('Network error'))

      const outputs = await fire(ctx)

      expect(outputs.get('error')).toBe('Network error')
      expect(outputs.get('status')).toBe(0)
    })
  })

  describe('HTTP Methods and Body', () => {
    it('should send POST request with body', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'POST'],
        ]),
        inputs: new Map([
          ['trigger', true],
          ['body', { name: 'test', value: 123 }],
        ]),
      })

      let capturedBody: string | undefined
      global.fetch = vi.fn().mockImplementation((_url, options) => {
        capturedBody = options?.body
        return Promise.resolve({
          ok: true,
          status: 201,
          headers: { get: () => 'application/json' },
          json: () => Promise.resolve({ id: 1 }),
        })
      })

      await httpExecutor(ctx)

      expect(capturedBody).toBe('{"name":"test","value":123}')
    })

    it('should not send body with GET request', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
          ['body', { ignored: true }],
        ]),
      })

      let capturedBody: string | undefined
      global.fetch = vi.fn().mockImplementation((_url, options) => {
        capturedBody = options?.body
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: () => Promise.resolve({}),
        })
      })

      await httpExecutor(ctx)

      expect(capturedBody).toBeUndefined()
    })
  })

  describe('Response Handling', () => {
    it('should parse JSON response', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ key: 'value', count: 42 }),
      })

      const outputs = await fire(ctx)

      expect(outputs.get('response')).toEqual({ key: 'value', count: 42 })
    })

    it('should handle text response', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/text'],
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('Hello, World!'),
      })

      const outputs = await fire(ctx)

      expect(outputs.get('response')).toBe('Hello, World!')
    })

    it('should handle HTTP error status', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/notfound'],
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ error: 'Not found' }),
      })

      const outputs = await fire(ctx)

      expect(outputs.get('status')).toBe(404)
      expect(outputs.get('error')).toBe('HTTP 404')
    })
  })

  describe('Caching', () => {
    it('should cache response between non-triggered calls', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ cached: 'value' }),
      })

      // First call with trigger
      await fire(ctx)

      // Second call without trigger - should return cached value
      ctx.inputs.set('trigger', false)
      const outputs = await httpExecutor(ctx)

      expect(outputs.get('response')).toEqual({ cached: 'value' })
      expect(outputs.get('status')).toBe(200)
    })

    it('should clear cache when node is disposed', async () => {
      const nodeId = 'test-cache-node'
      const ctx = createMockContext({
        nodeId,
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ data: 'test' }),
      })

      await fire(ctx)

      // Dispose node
      disposeHttpNode(nodeId)

      // Get cached value - should be default
      ctx.inputs.set('trigger', false)
      const outputs = await httpExecutor(ctx)

      expect(outputs.get('response')).toBeNull()
      expect(outputs.get('status')).toBe(0)
    })
  })

  describe('Garbage Collection', () => {
    it('should clean up orphaned node state', async () => {
      const nodeId1 = 'node-1'
      const nodeId2 = 'node-2'

      // Create state for two nodes
      const ctx1 = createMockContext({ nodeId: nodeId1 })
      const ctx2 = createMockContext({ nodeId: nodeId2 })

      ctx1.controls.set('url', 'https://api.example.com/1')
      ctx1.controls.set('method', 'GET')
      ctx1.inputs.set('trigger', true)

      ctx2.controls.set('url', 'https://api.example.com/2')
      ctx2.controls.set('method', 'GET')
      ctx2.inputs.set('trigger', true)

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ data: 'test' }),
      })

      await fire(ctx1)
      await fire(ctx2)

      // GC with only node-1 as valid
      gcHttpState(new Set([nodeId1]))

      // node-1 should still have cached data
      ctx1.inputs.set('trigger', false)
      const outputs1 = await httpExecutor(ctx1)
      expect(outputs1.get('status')).toBe(200)

      // node-2 should have lost its cache
      ctx2.inputs.set('trigger', false)
      const outputs2 = await httpExecutor(ctx2)
      expect(outputs2.get('status')).toBe(0)
    })

    it('should clear all state on disposeAllHttpNodes', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({ data: 'test' }),
      })

      await fire(ctx)

      disposeAllHttpNodes()

      ctx.inputs.set('trigger', false)
      const outputs = await httpExecutor(ctx)

      expect(outputs.get('response')).toBeNull()
      expect(outputs.get('status')).toBe(0)
    })
  })

  describe('No Connection Mode', () => {
    it('should return error when no connection and non-HTTP URL', async () => {
      const ctx = createMockContext({
        controls: new Map([
          ['url', '/api/data'], // Relative URL, no connection
          ['method', 'GET'],
        ]),
        inputs: new Map([
          ['trigger', true],
        ]),
      })

      const outputs = await httpExecutor(ctx)

      expect(outputs.get('error')).toBe('No connection selected')
      expect(outputs.get('status')).toBe(0)
      ctx.inputs.set('trigger', false)
      expect((await httpExecutor(ctx)).get('error')).toBe('No connection selected') // not for one frame only
    })
  })

  describe('Trigger gating (rising edge + in-flight)', () => {
    // Regression: a held-true trigger used to fire a fresh fetch every frame
    // (level-trigger, in-flight `loading` flag never read). Fetch must fire once
    // per rising edge only.
    function directCtx(trigger: unknown, nodeId = 'gate-node'): ExecutionContext {
      return createMockContext({
        nodeId,
        controls: new Map<string, unknown>([
          ['url', 'https://api.example.com/data'],
          ['method', 'GET'],
        ]),
        inputs: new Map<string, unknown>([['trigger', trigger]]),
      })
    }

    const okFetch = () =>
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve({}),
      })

    it('fires once on the rising edge, not every frame while held', async () => {
      const mockFetch = okFetch()
      global.fetch = mockFetch
      await httpExecutor(directCtx(true)) // rising edge → fetch
      await httpExecutor(directCtx(true)) // held → no fetch
      await httpExecutor(directCtx(true)) // held → no fetch
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('fires again on a new rising edge (release then re-press)', async () => {
      const mockFetch = okFetch()
      global.fetch = mockFetch
      await httpExecutor(directCtx(true)) // edge 1
      await settle()
      await httpExecutor(directCtx(false)) // release
      await httpExecutor(directCtx(true)) // edge 2
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('tracks edge state per node', async () => {
      const mockFetch = okFetch()
      global.fetch = mockFetch
      await httpExecutor(directCtx(true, 'a'))
      await httpExecutor(directCtx(true, 'b'))
      await httpExecutor(directCtx(true, 'a')) // 'a' held → no new fetch
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
  })

  describe('Never waits for the network', () => {
    // Regression: the executor awaited the fetch, so the frame (every node in the flow) waited
    // up to the timeout, and Loading was never seen on: it was switched off before returning.
    const URL_CONTROLS = (): Map<string, unknown> =>
      new Map<string, unknown>([['url', 'https://api.example.com/data'], ['method', 'GET']])

    /** A fetch that settles only when the test says, and reports whether it was aborted. */
    function heldFetch() {
      let resolve: (body: unknown) => void = () => {}
      let signal: AbortSignal | undefined
      global.fetch = vi.fn().mockImplementation((_url, options) => {
        signal = options?.signal
        return new Promise((res, rej) => {
          resolve = (body) => res({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: () => Promise.resolve(body) })
          signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted')
            error.name = 'AbortError'
            rej(error)
          })
        })
      })
      return { resolve: (body: unknown) => resolve(body), aborted: () => signal?.aborted ?? false }
    }

    it('returns on the frame it fires, with Loading on, and shows the response on a later frame', async () => {
      const fetch = heldFetch()
      const ctx = createMockContext({ controls: URL_CONTROLS(), inputs: new Map([['trigger', true]]) })

      const firing = httpExecutor(ctx)
      expect(firing).toBeInstanceOf(Map) // not a promise: the frame does not wait
      expect((firing as Map<string, unknown>).get('loading')).toBe(true)

      ctx.inputs.set('trigger', false)
      await settle()
      expect((httpExecutor(ctx) as Map<string, unknown>).get('loading')).toBe(true) // still in flight

      fetch.resolve({ temp: 21 })
      await settle()
      const done = httpExecutor(ctx) as Map<string, unknown>
      expect(done.get('loading')).toBe(false)
      expect(done.get('response')).toEqual({ temp: 21 })
      expect(done.get('status')).toBe(200)
    })

    it('keeps showing the last response while the next request is in flight', async () => {
      const fetch = heldFetch()
      const ctx = createMockContext({ controls: URL_CONTROLS(), inputs: new Map() })
      httpExecutor(Object.assign(ctx, { inputs: new Map([['trigger', true]]) }))
      fetch.resolve({ n: 1 })
      await settle()
      ctx.inputs.set('trigger', false)
      httpExecutor(ctx)

      ctx.inputs.set('trigger', true)
      const second = httpExecutor(ctx) as Map<string, unknown>
      expect(second.get('loading')).toBe(true)
      expect(second.get('response')).toEqual({ n: 1 })
    })

    it('ignores a Fetch while a request is in flight', async () => {
      heldFetch()
      const ctx = createMockContext({ controls: URL_CONTROLS(), inputs: new Map([['trigger', true]]) })
      httpExecutor(ctx)
      ctx.inputs.set('trigger', false)
      httpExecutor(ctx)
      ctx.inputs.set('trigger', true)
      httpExecutor(ctx) // a new rising edge, but the first request has not settled
      expect(global.fetch).toHaveBeenCalledTimes(1)
    })

    it('cancels the request on Stop and drops its result', async () => {
      const fetch = heldFetch()
      const ctx = createMockContext({ controls: URL_CONTROLS(), inputs: new Map([['trigger', true]]) })
      httpExecutor(ctx)

      disposeAllHttpNodes() // what Stop runs
      expect(fetch.aborted()).toBe(true)
      fetch.resolve({ late: true })
      await settle()

      ctx.inputs.set('trigger', false)
      const after = httpExecutor(ctx) as Map<string, unknown>
      expect(after.get('response')).toBeNull()
      expect(after.get('error')).toBeNull() // the cancel is not reported as an error
      expect(after.get('loading')).toBe(false)
    })

    it('cancels the request when its node is deleted', async () => {
      const fetch = heldFetch()
      const ctx = createMockContext({ nodeId: 'deleted', controls: URL_CONTROLS(), inputs: new Map([['trigger', true]]) })
      httpExecutor(ctx)
      gcHttpState(new Set(['another-node']))
      expect(fetch.aborted()).toBe(true)
    })

    /** An engine with the real executor, a frame counter wired to Fetch, and a sink after Response. */
    function engineFlow() {
      setActivePinia(createPinia())
      const engine = new ExecutionEngine(engineApp())
      engine.registerExecutor('http-request', httpExecutor)
      engine.registerLifecycles(collectedLifecycles())
      const seen = { frames: 0, response: undefined as unknown }
      engine.registerExecutor('count', () => new Map([['out', ++seen.frames]]))
      engine.registerExecutor('sink', (ctx) => {
        seen.response = ctx.inputs.get('in')
        return new Map()
      })
      const node = (id: string, nodeType: string, data: Record<string, unknown> = {}) =>
        ({ id, type: 'default', position: { x: 0, y: 0 }, data: { nodeType, ...data } }) as unknown as Node
      const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
        ({ id: `${source}-${target}`, source, sourceHandle, target, targetHandle }) as unknown as Edge
      engine.updateGraph(
        [node('go', 'count'), node('h', 'http-request', { url: 'https://api.example.com/data', method: 'GET' }), node('s', 'sink')],
        [edge('go', 'out', 'h', 'trigger'), edge('h', 'response', 's', 'in')],
      )
      return { engine, seen }
    }

    it('lets the rest of the flow keep running in the engine', async () => {
      const fetch = heldFetch()
      const { engine, seen } = engineFlow()

      for (let i = 0; i < 3; i++) await engine.executeFrame() // the fetch never settles meanwhile
      expect(seen.frames).toBe(3)
      expect(engine.getOutputValue('h', 'loading')).toBe(true)

      fetch.resolve({ ok: 1 })
      await settle()
      await engine.executeFrame()
      expect(seen.response).toEqual({ ok: 1 })
      expect(engine.getOutputValue('h', 'loading')).toBe(false)
    })

    it("cancels the request when the engine stops", async () => {
      const fetch = heldFetch()
      const { engine } = engineFlow()
      await engine.executeFrame()
      expect(engine.getOutputValue('h', 'loading')).toBe(true)
      engine.stop()
      expect(fetch.aborted()).toBe(true)
    })

    it('runs a connection request in the background too, and reads a status from its error', async () => {
      let reject: (e: Error) => void = () => {}
      const conn = { request: vi.fn(() => new Promise((_res, rej) => { reject = rej })) }
      const ctx = createMockContext({
        controls: new Map<string, unknown>([['connectionId', 'api'], ['url', '/items'], ['method', 'GET']]),
        inputs: new Map([['trigger', true]]),
        connection: (() => conn) as unknown as ExecutionContext['connection'],
      })

      const firing = httpExecutor(ctx) as Map<string, unknown>
      expect(firing.get('loading')).toBe(true)
      expect(conn.request).toHaveBeenCalledWith({ method: 'GET', path: '/items', headers: {}, body: undefined })

      reject(new Error('HTTP 503 Service Unavailable'))
      await settle()
      ctx.inputs.set('trigger', false)
      const done = httpExecutor(ctx) as Map<string, unknown>
      expect(done.get('status')).toBe(503)
      expect(done.get('error')).toBe('HTTP 503 Service Unavailable')
      expect(done.get('loading')).toBe(false)
    })
  })
})
