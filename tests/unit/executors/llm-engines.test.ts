/**
 * The LLM node's engines besides WebLLM (plan 7.9): your endpoint (through the connection's handle)
 * and Chrome's built-in model. The handle here stands in for a real AI Endpoint connection.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { llmExecutor } from '@latch/engine-ts/executors/webllm'
import { press } from '@/engine/nodePresses'
import { disposeChat } from '@/services/ai/chatRuns'

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

function handle() {
  return {
    protocol: 'ai-endpoint',
    status: 'connected',
    model: 'qwen3.5:9b',
    onStatusChange: () => () => {},
    stream: vi.fn(async function* (messages: Array<{ role: string; content: string }>) {
      yield { type: 'text', text: `you said ${messages.at(-1)!.content}` }
      return { text: '' }
    }),
    ask: vi.fn(async (url: string, q: string) => `about ${q}: ${url.slice(0, 5)}`),
  }
}

function ctx(nodeId: string, inputs: Record<string, unknown>, controls: Record<string, unknown>, h: unknown): ExecutionContext {
  return {
    nodeId,
    inputs: new Map(Object.entries(inputs)),
    controls: new Map(Object.entries(controls)),
    definition: { controls: [] } as unknown as ExecutionContext['definition'],
    deltaTime: 0,
    totalTime: 0,
    frameCount: 0,
    connection: () => h,
  } as unknown as ExecutionContext
}

afterEach(() => {
  for (const id of ['e1', 'e2', 'e3', 'c1']) disposeChat(id)
  vi.unstubAllGlobals()
})

describe('LLM on your endpoint', () => {
  it('streams the reply from the endpoint into Text, with the system prompt first', async () => {
    const h = handle()
    const controls = { engine: 'endpoint', endpoint: 'ep1', prompt: 'hello', system: 'Be brief.' }
    llmExecutor(ctx('e1', { trigger: true }, controls, h))
    await flush()
    const out = llmExecutor(ctx('e1', {}, controls, h)) as Map<string, unknown>
    expect(out.get('text')).toBe('you said hello')
    expect(out.get('done')).toBe(true)
    expect(h.stream.mock.calls[0][0][0]).toEqual({ role: 'system', content: 'Be brief.' })
  })

  it('with an Image wired, asks the endpoint\'s vision model about it', async () => {
    const h = handle()
    // happy-dom's canvas can't encode; the browser's does.
    const proto = HTMLCanvasElement.prototype as unknown as { toDataURL?: () => string }
    const had = proto.toDataURL
    proto.toDataURL = () => 'data:image/jpeg;base64,AAAA'
    const img = new ImageData(new Uint8ClampedArray(4 * 4 * 4), 4, 4)
    const controls = { engine: 'endpoint', endpoint: 'ep1', prompt: 'what is this', system: 'Look closely.' }
    press('e2', 'trigger') // the node's Generate button
    llmExecutor(ctx('e2', { image: img }, controls, h))
    await flush()
    expect(h.ask).toHaveBeenCalledTimes(1)
    expect(h.ask.mock.calls[0][0]).toMatch(/^data:/)
    expect(h.ask.mock.calls[0][2]).toMatchObject({ system: 'Look closely.' })
    expect(h.stream).not.toHaveBeenCalled()
    proto.toDataURL = had
  })

  it('says so when no endpoint is chosen', () => {
    const out = llmExecutor(ctx('e3', { trigger: true }, { engine: 'endpoint', prompt: 'x' }, null)) as Map<string, unknown>
    expect(out.get('_error')).toMatch(/AI Endpoint/)
  })
})

describe("LLM on Chrome's built-in model", () => {
  it('reports unsupported in a browser without it', () => {
    const out = llmExecutor(ctx('c1', { trigger: true }, { engine: 'chrome', prompt: 'x' }, null)) as Map<string, unknown>
    expect(out.get('supported')).toBe(false)
    expect(out.get('_error')).toMatch(/built-in model/)
  })
})
