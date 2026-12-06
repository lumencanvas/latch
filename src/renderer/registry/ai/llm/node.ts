import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition, ControlDefinition } from '@/stores/nodes'
import { llmExecutor } from '@/engine/executors/webllm'
import { press } from '@/engine/nodePresses'
import { webLLMService } from '@/services/ai/WebLLMService'
import { stopChat } from '@/services/ai/chatRuns'

/**
 * Where the reply comes from (plan 7.9): this GPU (WebLLM), Chrome's built-in model, or your own
 * endpoint (an AI Endpoint connection; its key stays in the connection). LLM → JSON shares these.
 */
export const ENGINE_CONTROL: ControlDefinition = {
  id: 'engine',
  type: 'select',
  label: 'Engine',
  default: 'gpu',
  description: "This GPU runs a model in the tab (WebLLM). Chrome's built-in model needs no download from LATCH (Chrome fetches its own). Your endpoint is a server you choose: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab",
  props: {
    options: [
      { value: 'gpu', label: 'This GPU' },
      { value: 'chrome', label: "Chrome's built-in" },
      { value: 'endpoint', label: 'Your endpoint' },
    ],
  },
}

export const ENDPOINT_CONTROL: ControlDefinition = {
  id: 'endpoint',
  type: 'connection',
  label: 'Endpoint',
  default: '',
  when: { engine: 'endpoint' },
  props: { protocol: 'ai-endpoint', placeholder: 'Choose an AI Endpoint…' },
}
import { deriveWebllmCatalog } from '../../../services/ai/models/webllm/derive'
import { modelSpecs } from '../../../services/ai/modelRegistry'

/**
 * WebLLM (MLC) model catalog — derived from the co-located `*.model.ts` specs under
 * `services/ai/models/webllm/` (EXTENSIBILITY §8; the first catalog turned into
 * derived data). All are q4f16_1 variants (the practical browser sweet spot) verified
 * present in the installed `@mlc-ai/web-llm` `prebuiltAppConfig.model_list`. The
 * curated order (tiny → large, coder + reasoning families grouped) lives in
 * `models/webllm/order.ts`; Llama-3.2-1B stays first, so `DEFAULT_WEBLLM_MODEL` is
 * unchanged. Mobile-class GPUs realistically handle the ≤2 GB tier; 7-8B needs a
 * desktop GPU. Adding a model = drop one `*.model.ts` + append its id to `order.ts`.
 *
 * NOTE: imports between this module and `engine/executors/webllm.ts` are one-directional —
 * this file imports `llmExecutor`; webllm.ts takes its default model from
 * `models/webllm/order.ts` (the same head-of-list id), never from here.
 */
export const WEBLLM_MODELS = deriveWebllmCatalog()

/**
 * The context a model above runs with, in tokens, which the prompt and the reply share. WebLLM's
 * prebuilt config sets it and LATCH doesn't override it: 4,096, but for the models whose spec says
 * otherwise (TinyLlama, 2,048). webllm-models.test.ts checks every one against the installed config.
 */
export function webllmContextTokens(modelId: string): number {
  return modelSpecs[modelId]?.load?.contextTokens ?? 4096
}

export const DEFAULT_WEBLLM_MODEL = WEBLLM_MODELS[0].id

export const llmNode: NodeDefinition = {
  id: 'llm',
  name: 'LLM (Streaming)',
  version: '1.0.0',
  category: 'ai',
  description: "Stream text from an LLM: on your GPU (WebLLM), Chrome's built-in model, or your own endpoint",
  icon: 'sparkles',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'prompt', type: 'string', label: 'Prompt' },
    { id: 'system', type: 'string', label: 'System' },
    { id: 'trigger', type: 'trigger', label: 'Generate' },
    { id: 'image', type: 'texture', label: 'Image', description: "With Engine: Your endpoint, a picture for its vision model to answer about (Janus-Pro 7B, Gemma 4, Qwen 3.5…)" },
  ],
  outputs: [
    { id: 'text', type: 'string', label: 'Text' },
    { id: 'generating', type: 'boolean', label: 'Generating' },
    { id: 'done', type: 'trigger', label: 'Done' },
    { id: 'supported', type: 'boolean', label: 'Supported' },
  ],
  controls: [
    ENGINE_CONTROL,
    ENDPOINT_CONTROL,
    {
      id: 'model',
      when: { engine: 'gpu' },
      type: 'select',
      label: 'Model',
      default: DEFAULT_WEBLLM_MODEL,
      props: { options: WEBLLM_MODELS.map((m) => ({ value: m.id, label: `${m.name} (${m.size})` })) },
    },
    { id: 'prompt', type: 'text', label: 'Prompt', default: '' },
    { id: 'system', type: 'text', label: 'System Prompt', default: '' },
    { id: 'maxTokens', type: 'number', label: 'Max Tokens', default: 512, props: { min: 16, max: 4096 } },
    { id: 'temperature', type: 'slider', label: 'Temperature', default: 0.7, props: { min: 0, max: 2, step: 0.1 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'generate', label: 'Generate' }, { type: 'button', bind: 'stop', label: 'Stop' }] },
      { widgets: [{ type: 'select', bind: 'engine', label: 'Engine' }] },
      { widgets: [{ type: 'select', bind: 'model', label: 'Model' }], when: { engine: 'gpu' } },
      { widgets: [{ type: 'connection', bind: 'endpoint', label: 'Endpoint' }], when: { engine: 'endpoint' } },
      { widgets: [{ type: 'text', bind: 'prompt', label: 'Prompt' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'system', label: 'System prompt' }] },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'maxTokens', label: 'Max tokens' }] },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'temperature', label: 'Temperature' }] },
    ],
  },
  tags: ['llm', 'language model', 'chat', 'webllm', 'gpt', 'generate', 'ai'],
  info: {
    overview:
      'Streams text from a chat LLM into the Text output as it writes. Engine picks where it runs: on your GPU via WebLLM (MLC; weights download once), Chrome\'s built-in model, or your own endpoint (an AI Endpoint connection: Ollama, llama-server, LM Studio or a hosted API, for models too big for a tab such as Janus-Pro 7B, Gemma 4 E4B or Qwen 3.5 9B; wire an Image in to ask its vision model about a picture). Press Generate or pulse the Generate input. This GPU needs WebGPU (Chrome/Edge desktop, or other WebGPU-capable browsers); without it, or without Chrome\'s built-in model, the Supported output is false. Weights download once (~1–4 GB) and are cached.',
    tips: [
      'Start with Llama 3.2 1B — it is the smallest/fastest; larger models need more VRAM.',
      'Wire a Retrieve node’s Context into the Prompt (or System) to ground answers in your own documents (RAG).',
      'Watch the Generating output to drive a "thinking" indicator; Done pulses when the stream finishes.',
    ],
    pairsWith: ['retrieve', 'vector-memory', 'feature-extraction', 'template'],
  },
}

export default defineNode({
  definition: llmNode,
  executor: llmExecutor,
  actions: {
    generate: (nodeId) => press(nodeId, 'trigger'),
    stop: (nodeId) => {
      webLLMService.interrupt(nodeId)
      stopChat(nodeId)
    },
  },
})
