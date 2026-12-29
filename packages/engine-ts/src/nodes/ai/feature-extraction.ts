import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { getCached, setCached, triggerFired, runModelInference } from '../../shared/ai/shared'
import declaration from '@/registry/ai/feature-extraction/node'

// Declares its model need — `defineNode` derives the populated `model` select + the
// standardized loading/progress/done/error outputs (deduped against those already
// declared) from the globally-injected AI catalog resolver.
export const featureExtractionExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  // ctx.str: a wired number is text too; anything else is none (it was used as text, and threw).
  const text = ctx.str('text', '')
  const trigger = ctx.inputs.get('trigger')

  // Run on an explicit trigger or when the (non-empty) text changes.
  const textChanged = text !== getCached<string>(`${ctx.nodeId}:lastText`, '')
  const fired = triggerFired(ctx.nodeId, trigger) // every frame (edge state), not short-circuited
  const shouldRun = !!text.trim() && (fired || textChanged)

  const { result, started } = runModelInference<number[]>(ctx, outputs, {
    task: 'feature-extraction',
    shouldRun,
    infer: (modelId) => aiInference.extractFeatures(text, modelId),
  })
  if (started) setCached(`${ctx.nodeId}:lastText`, text)

  // Empty/whitespace text clears the embedding to [] — the original cleared unconditionally
  // on empty text (independent of any trigger). Otherwise serve the latest.
  const embedding = !text.trim() ? [] : (result ?? [])
  outputs.set('embedding', embedding)
  outputs.set('dimensions', embedding.length)
  return outputs
}

export default defineNode({ ...declaration, executor: featureExtractionExecutor })
