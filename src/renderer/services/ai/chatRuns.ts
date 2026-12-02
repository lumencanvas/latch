/**
 * Replies from the engines other than WebLLM (plan 7.9): your own AI endpoint (a connection) and
 * Chrome's built-in model (the Prompt API). Per node, the same states the WebLLM service reports
 * (loading, generating, done, error, unsupported), so the LLM nodes read either the same way. A new
 * run on a node aborts the one before; Stop and delete abort too.
 */
import type { ChatEngine, ChatEvent, ChatResult } from '@hackbuild/chat'
import type { GenState } from './WebLLMService'

const IDLE: GenState = { status: 'idle', text: '', progress: 0 }

/** A run: a stream of reply events, or one answer (an image question). */
export type ChatRun = (signal: AbortSignal) => AsyncGenerator<ChatEvent, ChatResult | void> | Promise<string>

const states = new Map<string, GenState>()
const aborts = new Map<string, AbortController>()

export function chatState(nodeId: string): GenState {
  return states.get(nodeId) ?? IDLE
}

function set(nodeId: string, patch: Partial<GenState>): void {
  states.set(nodeId, { ...chatState(nodeId), ...patch })
}

/** Starts a reply for a node (fire and forget; read {@link chatState} each frame). */
export async function startChat(nodeId: string, run: ChatRun): Promise<void> {
  aborts.get(nodeId)?.abort()
  const ac = new AbortController()
  aborts.set(nodeId, ac)
  states.set(nodeId, { status: 'loading', text: '', progress: 0 })
  const live = () => aborts.get(nodeId) === ac && !ac.signal.aborted
  try {
    const out = run(ac.signal)
    if (out instanceof Promise) {
      const text = await out
      if (live()) set(nodeId, { status: 'done', text })
      return
    }
    let text = ''
    for (;;) {
      const step = await out.next()
      if (!live()) return
      if (step.done) break
      const e = step.value
      if (e.type === 'text') {
        text += e.text
        set(nodeId, { status: 'generating', text })
      }
    }
    set(nodeId, { status: 'done', text })
  } catch (e) {
    if (live()) set(nodeId, { status: 'error', error: e instanceof Error ? e.message : String(e) })
  } finally {
    if (aborts.get(nodeId) === ac) aborts.delete(nodeId)
  }
}

/** Stops a node's reply; what it had stays. */
export function stopChat(nodeId: string): void {
  aborts.get(nodeId)?.abort()
  aborts.delete(nodeId)
  const s = chatState(nodeId).status
  if (s === 'loading' || s === 'generating') set(nodeId, { status: 'done' })
}

/** Forgets a node (deleted). */
export function disposeChat(nodeId: string): void {
  stopChat(nodeId)
  states.delete(nodeId)
}

/** Stops every reply (flow stopped). */
export function stopAllChats(): void {
  for (const id of [...aborts.keys()]) stopChat(id)
}

/** Drops nodes that no longer exist. */
export function gcChats(valid: Set<string>): void {
  for (const id of [...states.keys()]) if (!valid.has(id)) disposeChat(id)
}

// ---- Chrome's built-in model --------------------------------------------------------------------

let chrome: Promise<ChatEngine> | null = null

/** Whether this browser has Chrome's built-in model (the Prompt API's LanguageModel). */
export function hasBuiltInModel(): boolean {
  return typeof (globalThis as { LanguageModel?: unknown }).LanguageModel !== 'undefined'
}

/** The Prompt API engine (Chrome downloads its model on first use, under Chrome's terms). */
export function builtInModel(): Promise<ChatEngine> {
  if (!chrome) {
    const p = import('@hackbuild/chat/prompt-api').then((m) => m.promptApi({ languages: ['en'] }))
    chrome = p
    p.catch(() => { if (chrome === p) chrome = null })
  }
  return chrome
}
