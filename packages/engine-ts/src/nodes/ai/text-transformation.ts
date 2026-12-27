import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { triggerFired, runModelInference } from '../../shared/ai/shared'
import declaration from '@/registry/ai/text-transformation/node'

// Declares its model need — `defineNode` derives the populated `model` select + the
// standardized loading/progress/done/error outputs (deduped against those already
// declared) from the globally-injected AI catalog resolver.
export const textTransformationExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const trigger = ctx.inputs.get('trigger')

  // Text from the input, or the typed text when the input is empty. A wired number is text too;
  // anything else is none (it was used as text as it came, and threw).
  const asText = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '')
  let text = asText(ctx.inputs.get('text'))
  if (!text) text = asText(ctx.controls.get('text'))

  const taskName = (ctx.controls.get('task') as string) ?? 'summarize'
  const maxTokens = (ctx.controls.get('maxTokens') as number) ?? 100

  // Prepend the task instruction for T5/Flan models.
  let taskPrompt: string
  switch (taskName) {
    case 'summarize':
      taskPrompt = `summarize: ${text}`
      break
    case 'translate':
      taskPrompt = `translate English to French: ${text}`
      break
    case 'paraphrase':
      taskPrompt = `paraphrase: ${text}`
      break
    default:
      taskPrompt = text
  }

  // Transform only on an explicit trigger carrying non-empty text.
  const triggered = triggerFired(ctx.nodeId, trigger)
  const shouldRun = triggered && !!text.trim()
  const { result } = runModelInference<string>(ctx, outputs, {
    task: 'text2text-generation',
    shouldRun,
    infer: (modelId) => aiInference.text2text(taskPrompt, { maxLength: maxTokens }, modelId),
  })

  // Preserve prior behavior: empty/whitespace text clears the result unconditionally
  // (the original cleared on empty text regardless of trigger). Otherwise serve the latest.
  outputs.set('result', !text.trim() ? '' : (result ?? ''))
  return outputs
}

export default defineNode({ ...declaration, executor: textTransformationExecutor })
