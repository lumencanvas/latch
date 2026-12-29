/**
 * WebLLM node executor — streaming local LLM over WebGPU (llm). The per-node maps
 * auto-clean via defineNodeState; the WebLLM service has its own defineLifecycle
 * cleanup. Extracted from index.ts (Phase 1 de-monolith).
 */
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState, defineLifecycle } from '@/engine/nodeState'
import { takePress } from '@/engine/nodePresses'
import { engineOf, engineState, startOnEngine, stopReply } from './chatEngines'
import { gcChats, stopAllChats } from '@/services/ai/chatRuns'
import { webLLMService } from '@/services/ai/WebLLMService'
// The default model is the head of the curated order list (a dependency-free leaf) — NOT
// `DEFAULT_WEBLLM_MODEL` from registry/ai/llm/node.ts, which imports THIS module for its
// executor (that was a node.ts ⇄ webllm.ts import cycle). derive.ts keeps the catalog in this
// exact order, so `WEBLLM_MODEL_ORDER[0] === DEFAULT_WEBLLM_MODEL` (pinned by a unit test).
import { WEBLLM_MODEL_ORDER } from '@/services/ai/models/webllm/order'

const DEFAULT_WEBLLM_MODEL = WEBLLM_MODEL_ORDER[0]

/**
 * LLM node: stream text from a local WebGPU model via {@link webLLMService}. On a
 * rising `trigger` edge it kicks off generation (fire-and-forget — never awaited,
 * so the render loop isn't blocked) and each frame outputs the current streamed
 * text + status. Without WebGPU the service yields an `unsupported` state and
 * `supported` goes false (a clear, non-throwing capability gate).
 */
export const llmTriggerPrev = defineNodeState<boolean>({ label: 'llm-trigger' })
export const llmPrevStatus = defineNodeState<string>({ label: 'llm-status' })

// The per-node maps above auto-clean via defineNodeState; the WebLLM *service*
// needs its own cleanup (drop per-node generations on removal; stop active
// generations on engine stop — but keep loaded engines, which are user-managed).
defineLifecycle({
  label: 'webllm-service',
  gc: (validNodeIds) => {
    webLLMService.gc(validNodeIds)
    gcChats(validNodeIds)
  },
  disposeAll: () => {
    void webLLMService.stopActive()
    stopAllChats()
  },
})

/** Why the node's engine couldn't start (no endpoint chosen, no built-in model), per node. */
export const llmStartError = defineNodeState<string>({ label: 'llm-start-error' })

export const llmExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const engine = engineOf(ctx)
  if (takePress(ctx.nodeId, 'stop')) stopReply(ctx.nodeId)
  const pressed = Boolean(ctx.inputs.get('trigger'))
  const prevPressed = llmTriggerPrev.get(ctx.nodeId) ?? false
  // The input's rising edge or the node's Generate button, read once.
  const fire = (pressed && !prevPressed) || takePress(ctx.nodeId, 'trigger')
  if (fire && engine !== 'gpu') {
    const prompt = String(ctx.inputs.get('prompt') ?? ctx.controls.get('prompt') ?? '')
    const system = String(ctx.inputs.get('system') ?? ctx.controls.get('system') ?? '')
    if (prompt) {
      const why = startOnEngine(ctx, engine, {
        prompt,
        system: system || undefined,
        maxTokens: Math.floor((ctx.controls.get('maxTokens') as number) ?? 512),
        temperature: (ctx.controls.get('temperature') as number) ?? 0.7,
        image: ctx.inputs.get('image'),
      })
      llmStartError.set(ctx.nodeId, why ?? '')
    }
  } else if (fire) {
    const prompt = String(ctx.inputs.get('prompt') ?? ctx.controls.get('prompt') ?? '')
    const system = String(ctx.inputs.get('system') ?? ctx.controls.get('system') ?? '')
    const model = (ctx.controls.get('model') as string) || DEFAULT_WEBLLM_MODEL
    const maxTokens = Math.floor((ctx.controls.get('maxTokens') as number) ?? 512)
    const temperature = (ctx.controls.get('temperature') as number) ?? 0.7
    if (prompt) {
      void webLLMService.startGeneration(ctx.nodeId, {
        model,
        prompt,
        system: system || undefined,
        maxTokens,
        temperature,
      })
    }
  }
  llmTriggerPrev.set(ctx.nodeId, pressed)

  const state = engine === 'gpu' ? webLLMService.getState(ctx.nodeId) : engineState(ctx, engine)
  const startError = engine === 'gpu' ? '' : llmStartError.get(ctx.nodeId) ?? ''
  const prevStatus = llmPrevStatus.get(ctx.nodeId)
  llmPrevStatus.set(ctx.nodeId, state.status)

  return new Map<string, unknown>([
    ['text', state.text],
    ['generating', state.status === 'loading' || state.status === 'generating'],
    // Fire `done` for a single frame on the transition into the done state.
    ['done', state.status === 'done' && prevStatus !== 'done'],
    ['supported', state.status !== 'unsupported'],
    ['_error', startError || (state.status === 'error' ? state.error ?? null : null)],
  ])
}
