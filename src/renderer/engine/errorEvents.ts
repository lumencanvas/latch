/**
 * Engine error events (node parity plan, E13): a node's error appearing, changing or clearing,
 * on a channel of its own (not MessageBus, which drops repeated values and uses user names).
 * The engine reports every node's current error each frame; only changes become events, so a
 * soft error re-reported every frame (or the same throw every frame) is one event, not sixty a
 * second. Catch Errors reads them; anything else can subscribe.
 */
import { defineLifecycle } from './nodeState'

export interface NodeErrorEvent {
  /** Increases by one per event. */
  seq: number
  nodeId: string
  /** The node's label (or type) at the time. */
  node: string
  type: string
  /** The new error, or null when it cleared. */
  message: string | null
  previous: string | null
  at: number
}

export interface CurrentError { message: string; node: string; type: string }

const current = new Map<string, CurrentError>()
const listeners = new Set<(e: NodeErrorEvent) => void>()
/** Recent events, oldest first, for readers that poll (Catch Errors). */
const recent: NodeErrorEvent[] = []
const MAX_RECENT = 200
let seq = 0

type ErrorInfo = { node?: string; type?: string }

/**
 * Would reporting `message` for this node be a change? The engine asks this for every node on
 * every frame, so it allocates nothing; only a change goes on to `reportNodeError`.
 */
export function errorChanged(nodeId: string, message: string | null): boolean {
  return (current.get(nodeId)?.message ?? null) !== message
}

/** A node's error now (null = none); only a change becomes an event. */
export function reportNodeError(nodeId: string, message: string | null, info: ErrorInfo = {}): void {
  const previous = current.get(nodeId)?.message ?? null
  if (previous === message) return
  const node = info.node || info.type || nodeId
  const type = info.type ?? ''
  if (message === null) current.delete(nodeId)
  else current.set(nodeId, { message, node, type })
  const e: NodeErrorEvent = { seq: ++seq, nodeId, node, type, message, previous, at: Date.now() }
  recent.push(e)
  if (recent.length > MAX_RECENT) recent.splice(0, recent.length - MAX_RECENT)
  for (const fn of listeners) {
    try { fn(e) } catch (err) { console.warn('[errorEvents] listener failed', err) }
  }
}

export function onNodeErrorChange(fn: (e: NodeErrorEvent) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Events after `afterSeq` (still in the recent window). */
export function errorEventsSince(afterSeq: number): NodeErrorEvent[] {
  if (!recent.length || recent[recent.length - 1].seq <= afterSeq) return []
  return recent.filter((e) => e.seq > afterSeq)
}

export function latestErrorSeq(): number {
  return seq
}

/** The last event before this run began (Play): readers start here, so a node that errors in the
 *  first frame, before a Catch Errors has run, is still caught. */
let runStart = 0
export function errorRunStartSeq(): number {
  return runStart
}

/** Nodes with an error right now. */
export function currentNodeErrors(): ReadonlyMap<string, CurrentError> {
  return current
}

defineLifecycle({
  label: 'error-events',
  // A deleted node's error is gone (no event: nothing is there to clear).
  gc: (valid) => { for (const id of [...current.keys()]) if (!valid.has(id)) current.delete(id) },
  disposeAll: () => { current.clear(); recent.length = 0; runStart = seq },
})
