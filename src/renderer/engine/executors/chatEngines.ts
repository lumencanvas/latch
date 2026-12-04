/**
 * The LLM nodes' engines besides WebLLM (plan 7.9): **Your endpoint** (an AI Endpoint connection: a
 * server you run, such as Ollama or llama-server, or a hosted API; the key stays in the connection)
 * and **Chrome's built-in model** (the Prompt API). Replies run in `services/ai/chatRuns`.
 */
import type { ExecutionContext } from '../ExecutionEngine'
import type { ControlDefinition } from '@/stores/nodes'
import type { AiEndpointHandle } from '@/services/connections/ConnectionHandle'
import type { ChatMessage, JsonSchema } from '@hackbuild/chat'
import { builtInModel, chatState, hasBuiltInModel, startChat } from '@/services/ai/chatRuns'
import { convertToImageData, endpointRequest, isSupportedImageInput } from '@/registry/ai/shared'
import type { GenState } from '@/services/ai/WebLLMService'

export type LlmEngine = 'gpu' | 'chrome' | 'endpoint'

/** Caption Image and Vision-Language-Action: their model in the tab, or an AI Endpoint (7.9). */
export const VISION_ENGINE_CONTROL: ControlDefinition = {
  id: 'engine',
  type: 'select',
  label: 'Engine',
  default: 'local',
  description:
    'On this device runs a small model in the tab. Your endpoint sends the picture to an AI Endpoint connection (a vision model on Ollama or llama-server, such as Janus-Pro 7B, Gemma 4 or Qwen 3.5): one request at a time, each frame interval or trigger',
  props: { options: [{ value: 'local', label: 'On this device' }, { value: 'endpoint', label: 'Your endpoint' }] },
}

/**
 * The AI Endpoint a vision node asks, when its Engine is Your endpoint: `remote` false on this
 * device; `handle` null when no connection is chosen (or it's down).
 */
export function visionEndpoint(ctx: ExecutionContext): { remote: boolean; handle: AiEndpointHandle | null } {
  if (ctx.controls.get('engine') !== 'endpoint') return { remote: false, handle: null }
  return { remote: true, handle: ctx.connection<AiEndpointHandle>({ controlId: 'endpoint', protocol: 'ai-endpoint' }) }
}

/**
 * Why there's no endpoint handle: none chosen, or one chosen that isn't connected (Auto Connect
 * off and never connected, or its last connect failed).
 */
export function noEndpointMessage(ctx: ExecutionContext): string {
  return ctx.controls.get('endpoint')
    ? 'The AI Endpoint isn\'t connected: connect it in Connections'
    : 'Choose an AI Endpoint connection'
}

/** Ask the endpoint about a picture (as a JPEG, at most 1024 px); Stop, delete or no answer aborts it. */
export async function askEndpoint(nodeId: string, handle: AiEndpointHandle, image: unknown, question: string, maxTokens: number): Promise<string> {
  const url = imageDataUrl(image)
  if (!url) throw new Error("Couldn't read the image")
  return endpointRequest(nodeId, (signal) => handle.ask(url, question, { maxTokens, signal }))
}

export function engineOf(ctx: ExecutionContext): LlmEngine {
  const e = ctx.controls.get('engine')
  return e === 'chrome' || e === 'endpoint' ? e : 'gpu'
}

export interface ChatRequest {
  prompt: string
  system?: string
  maxTokens: number
  temperature: number
  schema?: JsonSchema
  /** An image for the endpoint's vision model (a texture or a canvas). */
  image?: unknown
  /** A whole conversation (Character Chat), sent instead of `system` and `prompt`. */
  messages?: ChatMessage[]
}

/** A picture as a JPEG data URL, at most 1024 px on its long side. */
export function imageDataUrl(input: unknown): string | null {
  const img = convertToImageData(input)
  if (!img || typeof document === 'undefined') return null
  const k = Math.min(1, 1024 / Math.max(img.width, img.height))
  const src = document.createElement('canvas')
  src.width = img.width
  src.height = img.height
  src.getContext('2d')?.putImageData(img, 0, 0)
  const out = document.createElement('canvas')
  out.width = Math.round(img.width * k)
  out.height = Math.round(img.height * k)
  out.getContext('2d')?.drawImage(src, 0, 0, out.width, out.height)
  return out.toDataURL('image/jpeg', 0.85)
}

/** Starts a reply on the node's engine. Returns why it can't, or null when it started. */
export function startOnEngine(ctx: ExecutionContext, engine: Exclude<LlmEngine, 'gpu'>, req: ChatRequest): string | null {
  const messages: ChatMessage[] = req.messages ? [...req.messages] : []
  if (!req.messages) {
    if (req.system) messages.push({ role: 'system', content: req.system })
    messages.push({ role: 'user', content: req.prompt })
  }
  const opts = { maxTokens: req.maxTokens, temperature: req.temperature, ...(req.schema ? { schema: req.schema } : {}) }

  if (engine === 'chrome') {
    if (!hasBuiltInModel()) return "This browser has no built-in model (Chrome's Prompt API)"
    void startChat(ctx.nodeId, (signal) =>
      (async function* () {
        const e = await builtInModel()
        return yield* e.stream(messages, { ...opts, signal })
      })(),
    )
    return null
  }

  const handle = ctx.connection<AiEndpointHandle>({ controlId: 'endpoint', protocol: 'ai-endpoint' })
  if (!handle) return noEndpointMessage(ctx)
  if (req.image !== undefined && req.image !== null && isSupportedImageInput(req.image)) {
    const url = imageDataUrl(req.image)
    if (!url) return "Couldn't read the image"
    void startChat(ctx.nodeId, (signal) => handle.ask(url, req.prompt, { maxTokens: req.maxTokens, temperature: req.temperature, system: req.system, signal }))
    return null
  }
  void startChat(ctx.nodeId, (signal) => handle.stream(messages, { ...opts, signal }))
  return null
}

/** The node's reply state on a non-WebLLM engine. */
export function engineState(ctx: ExecutionContext, engine: Exclude<LlmEngine, 'gpu'>): GenState {
  const s = chatState(ctx.nodeId)
  if (engine === 'chrome' && !hasBuiltInModel() && s.status === 'idle') return { ...s, status: 'unsupported' }
  return s
}
