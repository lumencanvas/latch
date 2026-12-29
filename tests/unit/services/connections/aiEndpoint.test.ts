/**
 * The AI Endpoint connection (plan 7.9): it talks OpenAI-style (or Anthropic), keeps its key to
 * itself, and nodes only get `stream` and `ask`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ made: [] as Array<{ kind: string; opts: Record<string, unknown> }> }))
vi.mock('@hackbuild/chat/remote', () => {
  const engine = (kind: string) => (opts: Record<string, unknown>) => {
    h.made.push({ kind, opts })
    return {
      id: kind,
      async *stream() {
        yield { type: 'text', text: 'hel' }
        yield { type: 'text', text: 'lo' }
        return { text: 'hello' }
      },
      dispose: async () => {},
    }
  }
  return { openaiCompatible: engine('openai'), anthropicMessages: engine('anthropic') }
})

import { AiEndpointAdapterImpl, aiEndpointConnectionType, anthropicBase, scrub, type AiEndpointConfig } from '@/services/connections/adapters/AiEndpointAdapter'
import { getConnectionManager, resetConnectionManager } from '@/services/connections'
import { createConnectionHandle, type AiEndpointHandle } from '@/services/connections/ConnectionHandle'
import { redactConfig } from '@/services/connections/redactSecrets'
import { secretFieldIds } from '@/services/connections/secretPlaces'

const KEY = 'sk-live-very-secret-123'
const config = (over: Partial<AiEndpointConfig> = {}): AiEndpointConfig => ({
  ...(aiEndpointConnectionType.defaultConfig as AiEndpointConfig),
  id: 'ep1',
  name: 'Ollama',
  protocol: 'ai-endpoint',
  model: 'gemma4:e4b',
  apiKey: KEY,
  ...over,
})

beforeEach(() => {
  h.made.length = 0
  vi.restoreAllMocks()
})

describe('AI Endpoint connection', () => {
  it('its key is a secret: redacted for agents and exports', () => {
    expect(secretFieldIds(aiEndpointConnectionType)).toContain('apiKey')
    expect(redactConfig(config(), aiEndpointConnectionType).apiKey).not.toBe(KEY)
  })

  it('the handle a node gets streams replies and never exposes the key', async () => {
    const handle = createConnectionHandle(new AiEndpointAdapterImpl(config())) as AiEndpointHandle
    expect(JSON.stringify(handle)).not.toContain(KEY)
    expect(Object.keys(handle)).not.toContain('apiKey')
    let text = ''
    for await (const e of handle.stream([{ role: 'user', content: 'hi' }])) if (e.type === 'text') text += e.text
    expect(text).toBe('hello')
    expect(h.made[0]).toMatchObject({ kind: 'openai', opts: { base: 'http://localhost:11434/v1', model: 'gemma4:e4b', apiKey: KEY } })
    expect(handle.model).toBe('gemma4:e4b')
  })

  it('Anthropic with the form\'s default (Ollama) URL uses Anthropic\'s own', async () => {
    const handle = createConnectionHandle(new AiEndpointAdapterImpl(config({ api: 'anthropic' }))) as AiEndpointHandle
    for await (const _ of handle.stream([{ role: 'user', content: 'hi' }])) void _
    expect(h.made[0].kind).toBe('anthropic')
    expect(h.made[0].opts.base).toBeUndefined()
  })

  it('asks a vision model with an image_url part and the key only in the auth header', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ choices: [{ message: { content: ' a red bike ' } }] })))
    const handle = createConnectionHandle(new AiEndpointAdapterImpl(config({ model: 'janus-pro-7b' }))) as AiEndpointHandle
    expect(await handle.ask('data:image/jpeg;base64,AAA', 'What is this?')).toBe('a red bike')
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://localhost:11434/v1/chat/completions')
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`)
    const body = JSON.parse(init.body as string)
    expect(body.model).toBe('janus-pro-7b')
    expect(body.messages[0].content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA' } })
    await handle.ask('data:,', 'And now?', { system: 'Be brief.', temperature: 0.2 })
    const again = JSON.parse((fetch.mock.calls[1] as [string, RequestInit])[1].body as string)
    expect(again.messages[0]).toEqual({ role: 'system', content: 'Be brief.' })
    expect(again.temperature).toBe(0.2)
    expect(init.body as string).not.toContain(KEY)
  })

  it('an error that echoes the request comes back without the key', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(`bad auth for ${KEY}`, { status: 401 }))
    const handle = createConnectionHandle(new AiEndpointAdapterImpl(config())) as AiEndpointHandle
    await expect(handle.ask('data:,', 'x')).rejects.toThrow(/401/)
    await expect(handle.ask('data:,', 'x')).rejects.not.toThrow(new RegExp(KEY))
    expect(scrub(`x ${KEY} y`, KEY)).toBe('x •••• y')
  })

  it('an edit applies: a fixed model connects, and a new model and key reach the next request', async () => {
    resetConnectionManager()
    const m = getConnectionManager()
    m.addConnection(config({ id: 'ep-edit', model: '' }))
    await m.connect('ep-edit').catch(() => {})
    expect(m.getAdapter('ep-edit')!.status).toBe('error') // "Set the model name"
    m.updateConnection('ep-edit', { model: 'qwen3.5:9b' } as Partial<AiEndpointConfig>)
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
    expect(m.getAdapter('ep-edit')!.status).toBe('connected')
    m.updateConnection('ep-edit', { model: 'gemma4:e4b', apiKey: 'sk-new' } as Partial<AiEndpointConfig>)
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
    const handle = createConnectionHandle(m.getAdapter('ep-edit')!) as AiEndpointHandle
    for await (const _ of handle.stream([{ role: 'user', content: 'hi' }])) void _
    expect(h.made.at(-1)!.opts).toMatchObject({ model: 'gemma4:e4b', apiKey: 'sk-new' })
    expect(handle.model).toBe('gemma4:e4b')
    resetConnectionManager()
  })

  it("Anthropic's URL works with or without /v1 (its library adds /v1/messages)", () => {
    expect(anthropicBase('https://api.anthropic.com/v1')).toBe('https://api.anthropic.com')
    expect(anthropicBase('https://api.anthropic.com/v1/')).toBe('https://api.anthropic.com')
    expect(anthropicBase('https://proxy.test/anthropic')).toBe('https://proxy.test/anthropic')
  })
})
