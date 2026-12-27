import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { triggerFired, runModelInference } from '../../shared/ai/shared'
import declaration from '@/registry/ai/text-generation/node'

// Declares its model need — `defineNode` derives the populated `model` select + the
// standardized loading/progress/done/error outputs (deduped against those already
// declared) from the globally-injected AI catalog resolver.
export const textGenerationExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const trigger = ctx.inputs.get('trigger')

  // Get prompt from: 1) prompt input, 2) trigger value if string, 3) control
  let prompt = (ctx.inputs.get('prompt') as string) ?? ''

  // If trigger is a non-empty string and no prompt input, use trigger as prompt
  if (!prompt && typeof trigger === 'string' && trigger.trim()) {
    prompt = trigger
  }

  // Fall back to control value if still no prompt
  if (!prompt) {
    prompt = (ctx.controls.get('prompt') as string) ?? ''
  }

  const maxTokens = (ctx.controls.get('maxTokens') as number) ?? 50
  const temperature = (ctx.controls.get('temperature') as number) ?? 0.7

  // Generate only on an explicit trigger carrying a non-empty prompt; the shared
  // helper owns the model-loaded gate, the in-flight dedup, and the loading/progress/
  // done/error latching (previously open-coded here, with the error swallowed).
  const triggered = triggerFired(ctx.nodeId, trigger)
  const shouldRun = triggered && !!prompt.trim()
  const { result } = runModelInference<string>(ctx, outputs, {
    task: 'text-generation',
    shouldRun,
    infer: (modelId) => aiInference.generateText(prompt, { maxLength: maxTokens, temperature }, modelId),
  })

  // Preserve prior behavior: an explicit empty-prompt trigger clears the text;
  // otherwise serve the latest generation.
  outputs.set('text', triggered && !prompt.trim() ? '' : (result ?? ''))
  return outputs
}

export default defineNode({ ...declaration, executor: textGenerationExecutor })
