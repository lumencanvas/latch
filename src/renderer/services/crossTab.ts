/**
 * Flow changes between LATCH tabs (and windows) on one origin. Every tab keeps all flows in memory
 * and IndexedDB is shared, so a tab tells the others when it saves or deletes a flow and they
 * reload or drop their copy (usePersistence applies it). Without this a second tab showed stale
 * flows, and saving there brought deleted flows back.
 *
 * One BroadcastChannel per page; a page never receives its own messages. Where BroadcastChannel is
 * missing (old browsers, tests) nothing is sent and nothing arrives.
 */
export type FlowChange = { kind: 'saved' | 'deleted'; flowId: string }

const CHANNEL = 'latch-flows'
let channel: BroadcastChannel | null | undefined

function open(): BroadcastChannel | null {
  if (channel === undefined) channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null
  return channel
}

/** Tell the other tabs a flow was saved or deleted here. */
export function announceFlowChange(change: FlowChange): void {
  try {
    open()?.postMessage(change)
  } catch {
    /* closed or unavailable: the other tabs see it at their next load */
  }
}

function isFlowChange(v: unknown): v is FlowChange {
  const c = v as FlowChange
  return !!c && (c.kind === 'saved' || c.kind === 'deleted') && typeof c.flowId === 'string' && c.flowId.length > 0
}

/** Listen for other tabs' flow changes. Returns a function that stops listening. */
export function onFlowChangeElsewhere(fn: (change: FlowChange) => void): () => void {
  const ch = open()
  if (!ch) return () => {}
  const listener = (e: MessageEvent) => { if (isFlowChange(e.data)) fn(e.data) }
  ch.addEventListener('message', listener)
  return () => ch.removeEventListener('message', listener)
}

/** Tests: drop the page's channel so the next use opens a fresh one. */
export function __resetCrossTabForTest(): void {
  channel?.close()
  channel = undefined
}
