/**
 * Caption Image and Vision-Language-Action on Your endpoint (plan 7.9): the picture goes to an AI
 * Endpoint connection's vision model, no model in the tab needed. The handle stands in for a real
 * connection (its key never reaches the node; see aiEndpoint.test.ts).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import captionSpec, { imageCaptioningExecutor } from '@latch/engine-ts/nodes/ai/image-captioning'
import vlaSpec from '@latch/engine-ts/nodes/ai/vla'
import { disposeAllAINodes, endpointRequest, nodeCache, resetAINodeDisposal } from '@latch/engine-ts/shared/ai/shared'

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

const handle = () => ({
  protocol: 'ai-endpoint',
  status: 'connected',
  model: 'janus-pro-7b',
  onStatusChange: () => () => {},
  stream: vi.fn(),
  ask: vi.fn(async (_url: string, q: string) => `answer to ${q}`),
})

function ctx(nodeId: string, inputs: Record<string, unknown>, controls: Record<string, unknown>, h: unknown, frameCount = 1): ExecutionContext {
  return {
    nodeId,
    inputs: new Map(Object.entries(inputs)),
    controls: new Map(Object.entries(controls)),
    definition: { controls: [] } as unknown as ExecutionContext['definition'],
    deltaTime: 0,
    totalTime: 0,
    frameCount,
    connection: () => h,
  } as unknown as ExecutionContext
}

const proto = HTMLCanvasElement.prototype as unknown as { toDataURL?: () => string }
let had: (() => string) | undefined
beforeEach(() => {
  nodeCache.clear()
  had = proto.toDataURL
  proto.toDataURL = () => 'data:image/jpeg;base64,AAAA' // happy-dom's canvas can't encode
})
afterEach(() => { proto.toDataURL = had })

const img = () => new ImageData(new Uint8ClampedArray(4 * 4 * 4), 4, 4)

describe('vision nodes on Your endpoint', () => {
  it('Caption Image asks the endpoint for a sentence, with no model loaded in the tab', async () => {
    const h = handle()
    const controls = { engine: 'endpoint', endpoint: 'ep1', interval: 60 }
    let out = imageCaptioningExecutor(ctx('cap', { image: img() }, controls, h)) as Map<string, unknown>
    expect(out.get('error')).toBe('') // not "Model not loaded"
    expect(out.get('loading')).toBe(true)
    await flush()
    out = imageCaptioningExecutor(ctx('cap', { image: img() }, controls, h, 2)) as Map<string, unknown>
    expect(h.ask).toHaveBeenCalledTimes(1) // one request at a time; the interval hasn't elapsed
    expect(h.ask.mock.calls[0][0]).toBe('data:image/jpeg;base64,AAAA')
    expect(h.ask.mock.calls[0][1]).toMatch(/Describe this image/)
    expect(out.get('caption')).toBe('answer to Describe this image in one sentence.')
    expect(out.get('done')).toBe(true)
  })

  it('Vision-Language-Action sends its instruction and Max Tokens', async () => {
    const h = handle()
    const controls = { engine: 'endpoint', endpoint: 'ep1', maxTokens: 40 }
    vlaSpec.executor(ctx('vla', { image: img(), instruction: 'Which way is the door?' }, controls, h))
    await flush()
    const out = vlaSpec.executor(ctx('vla', { image: img(), instruction: 'Which way is the door?' }, controls, h, 2)) as Map<string, unknown>
    expect(h.ask.mock.calls[0].slice(1, 2)).toEqual(['Which way is the door?'])
    expect(h.ask.mock.calls[0][2]).toMatchObject({ maxTokens: 40 })
    expect(out.get('action')).toBe('answer to Which way is the door?')
  })

  it('says to choose a connection, and stays on the device by default', () => {
    let out = imageCaptioningExecutor(ctx('none', { image: img() }, { engine: 'endpoint' }, null)) as Map<string, unknown>
    expect(out.get('error')).toBe('Choose an AI Endpoint connection')
    out = imageCaptioningExecutor(ctx('down', { image: img() }, { engine: 'endpoint', endpoint: 'ep-off' }, null)) as Map<string, unknown>
    expect(out.get('error')).toMatch(/isn't connected: connect it in Connections/)
    const h = handle()
    out = imageCaptioningExecutor(ctx('dev', { image: img() }, {}, h)) as Map<string, unknown>
    expect(out.get('error')).toMatch(/not loaded/i) // the tab's model, as before
    expect(h.ask).not.toHaveBeenCalled()
  })

  it('the Model select shows only on this device, and Endpoint only for Your endpoint', () => {
    for (const spec of [captionSpec, vlaSpec]) {
      const c = (id: string) => spec.definition.controls.find((x) => x.id === id)
      expect(c('engine')?.default).toBe('local')
      expect(c('model')?.when).toEqual({ engine: 'local' })
      expect(c('endpoint')?.when).toEqual({ engine: 'endpoint' })
    }
  })

  it('Stop aborts a request that hangs, and one with no answer times out as an error', async () => {
    const h = handle()
    let signal: AbortSignal | undefined
    h.ask.mockImplementation((_u: string, _q: string, o?: { signal?: AbortSignal }) => {
      signal = o?.signal
      return new Promise<string>(() => {}) // the server never answers
    })
    imageCaptioningExecutor(ctx('hang', { image: img() }, { engine: 'endpoint', endpoint: 'ep1' }, h))
    await flush()
    expect(signal?.aborted).toBe(false)
    disposeAllAINodes() // Stop
    expect(signal?.aborted).toBe(true)
    resetAINodeDisposal()

    vi.useFakeTimers()
    const p = endpointRequest('slow', (s) => new Promise<string>((_r, reject) => s.addEventListener('abort', () => reject(s.reason))), 1000)
    vi.advanceTimersByTime(1000)
    await expect(p).rejects.toThrow(/no answer from the endpoint in 1 s/)
    vi.useRealTimers()
  })
})
