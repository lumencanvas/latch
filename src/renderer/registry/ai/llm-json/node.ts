import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { defineNodeState } from '@/engine/nodeState'
import { webLLMService } from '@/services/ai/WebLLMService'
import { parseLooseJSON } from '@hackbuild/structured'
import { schemaInstruction } from '@hackbuild/chat'
// (llm/node brings in the WebLLM service's clean-up: generations dropped on delete, stopped on Stop.)
import { WEBLLM_MODELS, DEFAULT_WEBLLM_MODEL, ENGINE_CONTROL, ENDPOINT_CONTROL } from '../llm/node'
import { engineOf, engineState, startOnEngine } from '@/engine/executors/chatEngines'
import { stopChat } from '@/services/ai/chatRuns'
import { problems, toSchema, type Schema } from './shape'
import { press, takePress } from '@/engine/nodePresses'

/**
 * LLM → JSON (parity 7.6): a local WebGPU model answers with one JSON object of a given shape, a
 * JSON Schema or just an example object. WebLLM's grammar keeps the model to the shape as it writes;
 * the reply is then read leniently (`@hackbuild/structured`) and checked, so Valid says whether every
 * required field is there with the right type. The last good object holds until the next one.
 */
const EXAMPLE = '{"mood": "calm", "color": "#3366ff", "speed": 0.5}'

interface JsonState {
  pressed: boolean
  status: string
  schema: Schema | null
  json: unknown
  valid: boolean
  error: string
}

export const jsonStates = defineNodeState<JsonState>({ label: 'llm-json' })

const definition: NodeDefinition = {
  id: 'llm-json',
  name: 'LLM → JSON',
  version: '1.0.0',
  category: 'ai',
  description: 'Asks a local WebGPU LLM for one JSON object of the shape you give: a schema or an example',
  icon: 'braces',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'prompt', type: 'string', label: 'Prompt' },
    { id: 'system', type: 'string', label: 'System' },
    { id: 'shape', type: 'any', label: 'Shape', description: 'A JSON Schema or an example object (text or object); overrides the control' },
    { id: 'trigger', type: 'trigger', label: 'Generate' },
  ],
  outputs: [
    { id: 'json', type: 'any', label: 'JSON' },
    { id: 'valid', type: 'boolean', label: 'Valid' },
    { id: 'text', type: 'string', label: 'Text' },
    { id: 'error', type: 'string', label: 'Error' },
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
    { id: 'prompt', type: 'text', label: 'Prompt', default: '', props: { multiline: true, wrap: true } },
    { id: 'shape', type: 'text', label: 'Shape', default: EXAMPLE, props: { multiline: true, placeholder: EXAMPLE } },
    { id: 'system', type: 'text', label: 'System Prompt', default: '', props: { multiline: true, wrap: true } },
    { id: 'maxTokens', type: 'number', label: 'Max Tokens', default: 256, props: { min: 16, max: 4096 } },
    { id: 'temperature', type: 'slider', label: 'Temperature', default: 0.3, props: { min: 0, max: 2, step: 0.1 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'generate', label: 'Generate' }, { type: 'button', bind: 'stop', label: 'Stop' }] },
      { widgets: [{ type: 'select', bind: 'engine', label: 'Engine' }] },
      { widgets: [{ type: 'select', bind: 'model', label: 'Model' }], when: { engine: 'gpu' } },
      { widgets: [{ type: 'connection', bind: 'endpoint', label: 'Endpoint' }], when: { engine: 'endpoint' } },
      { widgets: [{ type: 'text', bind: 'prompt', label: 'Prompt' }] },
      { widgets: [{ type: 'text', bind: 'shape', label: 'Shape' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'system', label: 'System prompt' }] },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'maxTokens', label: 'Max tokens' }] },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'temperature', label: 'Temperature' }] },
      { widgets: [{ type: 'readout', bind: 'valid', source: 'output', label: 'Valid' }] },
      { widgets: [{ type: 'readout', bind: 'error', source: 'output', label: 'Error' }] },
    ],
  },
  tags: ['llm', 'json', 'structured output', 'schema', 'json schema', 'extract', 'classify', 'webllm', 'ai', 'grammar'],
  info: {
    overview:
      'Turns words into data you can wire: a local LLM answers with one JSON object of the shape you give, so its fields can drive colours, speeds, scenes or messages. Give the shape as an example object ({"mood": "calm", "speed": 0.5}) or as a JSON Schema (for choices, use "enum"). The model is held to the shape as it writes; Valid says whether every field came back with the right type. Runs on your GPU through WebLLM (WebGPU); weights download once and are cached.',
    tips: [
      'Wire JSON into Object Get to pull out one field.',
      'For a fixed set of answers, use a schema: {"type":"object","properties":{"mood":{"enum":["calm","wild","sad"]}},"required":["mood"]}.',
      'A low Temperature (0–0.3) gives steadier answers; raise Max Tokens if Valid is false because the reply was cut off.',
      'Feed Speech Recognition into the Prompt to turn spoken requests into settings.',
    ],
    pairsWith: ['llm', 'object-get', 'router', 'speech-recognition', 'template'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const st = jsonStates.getOrCreate(ctx.nodeId, () => ({ pressed: false, status: 'idle', schema: null, json: null, valid: false, error: '' }))
  const pressed = Boolean(ctx.inputs.get('trigger'))
  if ((pressed && !st.pressed) || takePress(ctx.nodeId, 'trigger')) {
    const prompt = ctx.str('prompt', '')
    const wired = ctx.inputs.get('shape')
    try {
      st.schema = toSchema(wired ?? ctx.controls.get('shape') ?? EXAMPLE)
      st.error = prompt ? '' : 'Give a prompt'
    } catch (e) {
      st.schema = null
      st.error = `Shape: ${e instanceof Error ? e.message : String(e)}`
    }
    const engine = engineOf(ctx)
    if (st.schema && prompt && engine !== 'gpu') {
      // The endpoint or Chrome's model takes the schema natively, falling back to words when refused.
      const why = startOnEngine(ctx, engine, {
        prompt,
        system: wiredOrTyped(ctx, 'system') || undefined, // an empty wired one dropped the typed
        maxTokens: Math.floor(ctx.num('maxTokens', 256)),
        temperature: ctx.num('temperature', 0.3),
        schema: st.schema,
      })
      if (why) st.error = why
    } else if (st.schema && prompt) {
      void webLLMService.startGeneration(ctx.nodeId, {
        model: (ctx.controls.get('model') as string) || DEFAULT_WEBLLM_MODEL,
        prompt,
        system: wiredOrTyped(ctx, 'system') || undefined, // an empty wired one dropped the typed
        maxTokens: Math.floor(ctx.num('maxTokens', 256)),
        temperature: ctx.num('temperature', 0.3),
        schema: JSON.stringify(st.schema),
        schemaFallback: schemaInstruction(st.schema as Parameters<typeof schemaInstruction>[0]),
      })
    }
  }
  st.pressed = pressed

  const engine = engineOf(ctx)
  const gen = engine === 'gpu' ? webLLMService.getState(ctx.nodeId) : engineState(ctx, engine)
  const finished = gen.status === 'done' && st.status !== 'done'
  st.status = gen.status
  if (finished && st.schema) {
    const value = parseLooseJSON(gen.text)
    if (value === null) {
      st.valid = false
      st.error = gen.text.trim() ? 'The reply had no JSON object' : 'The reply was empty'
    } else {
      const issues = problems(st.schema, value)
      st.valid = issues.length === 0
      if (st.valid) st.json = value // JSON only ever holds a whole object; Text has the raw reply
      st.error = issues.slice(0, 3).join('; ')
    }
  }
  if (gen.status === 'error' && gen.error) st.error = gen.error

  return new Map<string, unknown>([
    ['json', st.json],
    ['valid', st.valid],
    ['text', gen.text],
    ['error', st.error],
    ['generating', gen.status === 'loading' || gen.status === 'generating'],
    ['done', finished],
    ['supported', gen.status !== 'unsupported'],
    ['_error', st.error || null],
  ])
}

export default defineNode({
  definition,
  executor,
  actions: {
    generate: (nodeId) => press(nodeId, 'trigger'),
    stop: (nodeId) => {
      webLLMService.interrupt(nodeId)
      stopChat(nodeId)
    },
  },
})
