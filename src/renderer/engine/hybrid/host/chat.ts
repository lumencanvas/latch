/**
 * Replies from language models for the Rust nodes: a person's AI endpoint (`connections.ts` starts
 * those), Chrome's built-in model, and WebLLM on this GPU, whose service keeps each node's state.
 */
import { builtInModel, hasBuiltInModel } from '@/services/ai/chatRuns'
import { WEBLLM_MODEL_ORDER } from '@/services/ai/models/webllm/order'
import { webLLMService, type GenerationRequest, type GenState } from '@/services/ai/WebLLMService'
import type { ChatEvent, ChatMessage, StreamOptions } from '@hackbuild/chat'

type Step = { text: string } | { ended: true } | { failed: string }

export class ChatHost {
  private readonly replies = new Map<number, { abort: AbortController; steps: Step[] }>()
  private made = 0

  /** A reply under way: its text as it comes, then its end or why it failed. */
  reply(run: (signal: AbortSignal, say: (text: string) => void) => Promise<void>): number {
    const abort = new AbortController()
    const steps: Step[] = []
    this.replies.set(++this.made, { abort, steps })
    void run(abort.signal, (text) => steps.push({ text })).then(
      () => steps.push({ ended: true }),
      (e) => steps.push({ failed: e instanceof Error ? e.message : String(e) }),
    )
    return this.made
  }

  /** A streamed one: only its text reaches the node. */
  stream(events: (signal: AbortSignal) => AsyncIterable<ChatEvent> | Promise<AsyncIterable<ChatEvent>>): number {
    return this.reply(async (signal, say) => {
      for await (const e of await events(signal)) if (e.type === 'text') say(e.text)
    })
  }

  /** What a reply brought since it was last asked, in order. Its end is said once. */
  steps(reply: number): Step[] {
    const steps = this.replies.get(reply)?.steps.splice(0) ?? []
    if (steps.some((s) => !('text' in s))) this.replies.delete(reply)
    return steps
  }

  abort(reply: number): void {
    this.replies.get(reply)?.abort.abort()
    this.replies.delete(reply)
  }

  hasBuiltIn(): boolean {
    return hasBuiltInModel()
  }

  builtIn(messages: ChatMessage[], opts: StreamOptions): number {
    return this.stream(async (signal) => (await builtInModel()).stream(messages, { ...opts, signal }))
  }

  gpuStart(node: string, request: GenerationRequest): void {
    void webLLMService.startGeneration(node, { ...request, model: request.model || WEBLLM_MODEL_ORDER[0] })
  }

  gpu(node: string): GenState {
    return webLLMService.getState(node)
  }
}
