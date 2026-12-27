/**
 * AI endpoint adapter (plan 7.9): a language or vision model you run or rent, reached over HTTP: any
 * OpenAI-style chat completions server (Ollama, llama.cpp's llama-server, LM Studio, vLLM, a hosted
 * API) or Anthropic's Messages API. For models too big for a tab: Janus-Pro 7B (llama-server with
 * its vision projector), Gemma 4 E4B and Qwen 3.5 9B (Ollama), as hackbuild's vision 0.3.0 lists.
 *
 * Like every connection, the broker holds the config, the API key included (a password field, so
 * it's redacted for agents and left out of exported and shared flows); nodes get a handle with
 * `stream` and `ask`, never the key. The key is sent only in the request's auth header and never
 * appears in an error message.
 */
import { BaseAdapter } from './BaseAdapter'
import type { BaseConnectionConfig, ConnectionTypeDefinition } from '../types'
import type { ChatEngine, ChatEvent, ChatMessage, ChatResult, StreamOptions } from '@hackbuild/chat'
import { askServer } from './askServer'
import { OLLAMA, anthropicBase, chatEngine, scrub, streamReply, type AiEndpointChatConfig } from './aiEndpointChat'

export { anthropicBase, scrub } from './aiEndpointChat'

export interface AiEndpointConfig extends BaseConnectionConfig, AiEndpointChatConfig {
  protocol: 'ai-endpoint'
}

export class AiEndpointAdapterImpl extends BaseAdapter {
  private cfg: AiEndpointConfig
  private engine: Promise<ChatEngine> | null = null

  constructor(config: AiEndpointConfig) {
    super(config.id, 'ai-endpoint', config)
    this.cfg = config
    this.bufferEnabled = false
  }

  /** Request/response: there's nothing to hold open, so it is ready once configured. */
  protected async doConnect(): Promise<void> {
    if (!this.cfg.baseUrl) throw new Error('Set the endpoint URL')
    if (!this.cfg.model) throw new Error('Set the model name')
  }

  /** Asks for the server's models, which takes the key, and looks for the one named. */
  async check(): Promise<void> {
    await this.doConnect()
    const { api, apiKey, model } = this.cfg
    const headers: Record<string, string> = {}
    let base = this.cfg.baseUrl.replace(/\/+$/, '')
    if (api === 'anthropic') {
      base = base === OLLAMA ? 'https://api.anthropic.com/v1' : `${anthropicBase(base)}/v1`
      Object.assign(headers, { 'x-api-key': apiKey ?? '', 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' })
    } else if (apiKey) headers.authorization = `Bearer ${apiKey}`
    const res = await askServer(`${base}/models?limit=1000`, { headers })
    if (res.status === 401 || res.status === 403) throw new Error(apiKey ? "The server doesn't take this key" : 'The server needs a key')
    if (!res.ok) return // it answers, and not every server lists its models
    const list = ((await res.json().catch(() => null)) as { data?: Array<{ id?: string }> } | null)?.data
    const names = Array.isArray(list) ? list.map((m) => m.id) : []
    if (names.length && !names.some((n) => n === model || n === `${model}:latest`)) {
      throw new Error(`The server has no “${model}”. It has ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}`)
    }
  }

  protected async doDisconnect(): Promise<void> {
    const e = this.engine
    this.engine = null
    if (e) await e.then((x) => x.dispose()).catch(() => {})
  }

  protected async doSend(): Promise<void> {
    throw new Error('An AI endpoint is used through an LLM node, not Send')
  }

  /** An edited model, key or URL applies to the next request. */
  reconfigure(config: BaseConnectionConfig): void {
    this.cfg = config as AiEndpointConfig
    this.config = config
    const e = this.engine
    this.engine = null
    if (e) void e.then((x) => x.dispose()).catch(() => {})
  }

  get model(): string {
    return this.cfg.model
  }

  /** The engine, made once per config (aiEndpointChat.ts); a failed one is made again next time. */
  private chat(): Promise<ChatEngine> {
    if (!this.engine) {
      this.engine = chatEngine(this.cfg)
      this.engine.catch(() => { this.engine = null })
    }
    return this.engine
  }

  /** Streams a reply; errors come back without the key in them. */
  stream(messages: readonly ChatMessage[], opts?: StreamOptions): AsyncGenerator<ChatEvent, ChatResult> {
    return streamReply(() => this.chat(), () => this.cfg.apiKey, messages, opts)
  }

  /**
   * Asks the endpoint's vision model about an image (a data URL), OpenAI-style `image_url` parts.
   * Anthropic's API takes images differently and isn't offered here.
   */
  async ask(imageUrl: string, question: string, opts: { maxTokens?: number; signal?: AbortSignal; system?: string; temperature?: number } = {}): Promise<string> {
    if (this.cfg.api !== 'openai') throw new Error('Images go to OpenAI-style endpoints (Ollama, llama-server, LM Studio, vLLM)')
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (this.cfg.apiKey) headers.authorization = `Bearer ${this.cfg.apiKey}`
    const body = {
      model: this.cfg.model,
      stream: false,
      max_tokens: opts.maxTokens ?? 256,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      messages: [
        ...(opts.system ? [{ role: 'system', content: opts.system }] : []),
        { role: 'user', content: [{ type: 'text', text: question }, { type: 'image_url', image_url: { url: imageUrl } }] },
      ],
    }
    const res = await fetch(`${this.cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(opts.signal ? { signal: opts.signal } : {}),
    })
    if (!res.ok) throw new Error(scrub(`The endpoint answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`, this.cfg.apiKey))
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
    return (json.choices?.[0]?.message?.content ?? '').trim()
  }
}

export const aiEndpointConnectionType: ConnectionTypeDefinition<AiEndpointConfig> = {
  id: 'ai-endpoint',
  name: 'AI Endpoint',
  icon: 'sparkles',
  color: '#8B5CF6',
  category: 'cloud',
  description: 'A language or vision model on a server: your own (Ollama, llama-server, LM Studio) or a hosted API. For models too big for the browser, such as Janus-Pro 7B, Gemma 4 E4B or Qwen 3.5 9B.',
  platforms: ['web', 'electron'],
  configControls: [
    {
      id: 'api',
      type: 'select',
      label: 'API',
      default: 'openai',
      props: { options: [{ value: 'openai', label: 'OpenAI-style (Ollama, llama-server, LM Studio, vLLM…)' }, { value: 'anthropic', label: 'Anthropic Messages' }] },
    },
    { id: 'baseUrl', type: 'text', label: 'Endpoint URL', description: 'Up to and including /v1. Ollama: http://localhost:11434/v1 (start it with OLLAMA_ORIGINS set to this page\'s origin)', default: OLLAMA },
    { id: 'model', type: 'text', label: 'Model', description: 'As the server names it, e.g. gemma4:e4b, qwen3.5:9b, or Janus-Pro-7B on llama-server', default: '' },
    { id: 'apiKey', type: 'text', label: 'API key', description: 'Only if the server needs one. Kept with this connection, never in flows', default: '', props: { type: 'password' } },
    { id: 'autoConnect', type: 'checkbox', label: 'Auto Connect', default: true },
  ],
  defaultConfig: {
    api: 'openai',
    baseUrl: OLLAMA,
    model: '',
    apiKey: '',
    autoConnect: true,
    autoReconnect: false,
    reconnectDelay: 5000,
    maxReconnectAttempts: 0,
  },
  createAdapter: (config) => new AiEndpointAdapterImpl(config),
}
