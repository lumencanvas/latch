import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { defineNodeState } from '@/engine/nodeState'
import { webLLMService } from '@/services/ai/WebLLMService'
import { parseLooseJSON } from '@hackbuild/structured'
import { schemaInstruction } from '@hackbuild/chat'
import { DEFAULT_WEBLLM_MODEL } from '@/registry/ai/llm/node'
import { engineOf, engineState, startOnEngine, stopReply } from '../../executors/chatEngines'
import { problems, toSchema, type Schema } from '@/registry/ai/llm-json/shape'
import { takePress } from '@/engine/nodePresses'
import declaration, { EXAMPLE } from '@/registry/ai/llm-json/node'

interface JsonState {
  pressed: boolean
  status: string
  schema: Schema | null
  json: unknown
  valid: boolean
  error: string
}

export const jsonStates = defineNodeState<JsonState>({ label: 'llm-json' })

const executor = (ctx: ExecutionContext) => {
  const st = jsonStates.getOrCreate(ctx.nodeId, () => ({ pressed: false, status: 'idle', schema: null, json: null, valid: false, error: '' }))
  if (takePress(ctx.nodeId, 'stop')) stopReply(ctx.nodeId)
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

export default defineNode({ ...declaration, executor })
