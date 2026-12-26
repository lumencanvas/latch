/**
 * An AI Endpoint's chat (plan 7.9), apart from the connection around it: the engine for a config,
 * an OpenAI-style chat completions server or Anthropic's Messages API (`@hackbuild/chat/remote`,
 * streaming over server-sent events), and a reply streamed on it with the key scrubbed from its
 * errors. AiEndpointAdapter keeps the connection (and caches the engine); the native host runs
 * this same file in QuickJS (native/crates/latch-code, `ai-endpoint.entry.js`).
 */
import type { ChatEngine, ChatEvent, ChatMessage, ChatResult, StreamOptions } from '@hackbuild/chat'

/** Ollama's OpenAI-style endpoint: the connection form's default URL. */
export const OLLAMA = 'http://localhost:11434/v1'

/** What the chat needs from an AI Endpoint connection's config. */
export interface AiEndpointChatConfig {
  api: 'openai' | 'anthropic'
  /** Up to and including /v1, e.g. http://localhost:11434/v1 (Ollama). */
  baseUrl: string
  apiKey?: string
  model: string
}

/** Anthropic's library adds /v1/messages itself: a URL typed "up to and including /v1" loses it. */
export function anthropicBase(url: string): string {
  return url.replace(/\/+$/, '').replace(/\/v1$/, '')
}

/** Removes the key from text that might echo a request (a proxy's error page). */
export function scrub(text: string, key: string | undefined): string {
  return key ? text.split(key).join('••••') : text
}

/** The chat engine for a config (the remote engines load on first use). */
export function chatEngine(cfg: AiEndpointChatConfig): Promise<ChatEngine> {
  const { api, baseUrl, apiKey, model } = cfg
  return import('@hackbuild/chat/remote').then((r) =>
    api === 'anthropic'
      ? // The form's default URL is Ollama's: for Anthropic, left as is, the library's own default applies.
        r.anthropicMessages({ model, apiKey, ...(baseUrl && baseUrl !== OLLAMA ? { base: anthropicBase(baseUrl) } : {}) })
      : r.openaiCompatible({ base: baseUrl, model, apiKey }),
  )
}

/**
 * Streams a reply on the engine `engine()` gives; errors come back without the key in them (the key
 * read when one does, as an edited connection's may have changed).
 */
export async function* streamReply(
  engine: () => Promise<ChatEngine>,
  key: () => string | undefined,
  messages: readonly ChatMessage[],
  opts?: StreamOptions,
): AsyncGenerator<ChatEvent, ChatResult> {
  try {
    const e = await engine()
    return yield* e.stream(messages, opts)
  } catch (e) {
    // The original is not attached as `cause`: its message (and a proxy's echo) may hold the key.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(scrub(e instanceof Error ? e.message : String(e), key()))
  }
}
