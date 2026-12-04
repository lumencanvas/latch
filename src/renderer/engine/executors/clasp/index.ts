/**
 * CLASP Protocol Executors
 *
 * Full-featured CLASP connectivity nodes using the @clasp-to/core library.
 * Implements connection management with named connections that can be shared
 * across multiple nodes, similar to Node-RED's config node pattern.
 *
 * Node Types:
 * - clasp-connection: Manages a named connection (can be shared)
 * - clasp-subscribe: Subscribes to address patterns
 * - clasp-set: Sets parameter values
 * - clasp-emit: Emits events
 * - clasp-get: Gets current parameter value
 * - clasp-stream: Sends high-rate stream data
 * - clasp-bundle: Sends atomic bundles
 * - clasp-video-receive: Receives video from CLASP relay room
 * - clasp-video-send: Sends video to CLASP relay room
 * - clasp-gesture: Receives gesture signals
 *
 * Workstream B (behavior co-location) — INTENTIONAL EXCEPTION. Unlike the other five
 * service-backed categories (3d/audio/visual/ai/connectivity), whose executor bodies were
 * moved into each `registry/<cat>/<id>/node.ts` (shared state → `registry/<cat>/shared.ts`),
 * clasp's executors stay HERE on purpose:
 *   1. This module value-imports the `@/stores/connections` Pinia store, which transitively
 *      re-enters the eager `nodeRegistry` glob — a load-time cycle. The 10 `registry/clasp/<id>/
 *      node.ts` files already dodge it by LAZY-importing this module (`await import(
 *      '@/engine/executors/clasp')`); inlining the bodies would force a store value-import that
 *      the `node-import-hygiene` guard forbids and that would re-close the cycle.
 *   2. `tests/contracts/public-exports.ts` pins the FILE PATH `@/engine/executors/clasp` as
 *      exporting `disposeAllClaspConnections`/`gcClaspState`; `executors/index.ts` re-exports the
 *      cleanup helpers via the eager `./claspRuntime` facade (NOT a static `./clasp` import, which
 *      defeated the lazy imports); clasp tests import `stopVideoElement` from here.
 * These executors are store-coupled shared infrastructure by nature, so this module IS the
 * category's shared module. Leave it here (maintainer decision, 2026-07-12).
 *
 * The module is a folder (refactor 3.6): `connections.ts` (the pool, connect and reconnect),
 * `messages.ts` (the signal nodes), `video.ts` (video send and receive) and this index, which keeps
 * the import path and every name it exported, and owns the teardown across all three.
 */

import { _setClaspModule } from '../claspRuntime'
import { claspConnections, claspState, disconnect, nodeSubscriptions } from './connections'
import { disposeClaspGestureNode, gestureState } from './messages'
import { disposeClaspVideoReceiveNode, disposeClaspVideoSendNode, videoReceiveState, videoSendState } from './video'

// The executors and helpers, under the names this module has always exported.
export {
  claspConnectionExecutor,
  claspSubscribeExecutor,
  claspSetExecutor,
  claspEmitExecutor,
  claspGetExecutor,
  claspStreamExecutor,
  claspBundleExecutor,
  claspGestureExecutor,
} from './messages'
export { claspVideoReceiveExecutor, claspVideoSendExecutor, stopVideoElement } from './video'

// ============================================================================
// Cleanup and Disposal
// ============================================================================

/**
 * Dispose a CLASP node and clean up resources
 */
export function disposeClaspNode(nodeId: string): void {
  // Clean up subscriptions
  const sub = nodeSubscriptions.get(nodeId)
  if (sub) {
    try { sub.unsubscribe() } catch { /* client may already be closed */ }
    nodeSubscriptions.delete(nodeId)
  }

  // Release this node from EVERY connection it used (connection nodes and send/get/video
  // nodes register too, not just subscribers). A connection is closed only when its last
  // user goes — previously a connection node was never released (it has no subscription
  // entry), and deleting one subscribe node closed a link other nodes were still using.
  for (const [connectionId, connection] of claspConnections) {
    if (!connection.subscribers.delete(nodeId)) continue
    if (connection.subscribers.size === 0) {
      disconnect(connection)
      claspConnections.delete(connectionId)
    }
  }

  // Clean up state cache entries for this node
  const keysToDelete: string[] = []
  for (const key of claspState.keys()) {
    if (key.startsWith(`${nodeId}:`)) {
      keysToDelete.push(key)
    }
  }
  for (const key of keysToDelete) {
    claspState.delete(key)
  }

  // Clean up video/gesture state
  disposeClaspVideoReceiveNode(nodeId)
  disposeClaspVideoSendNode(nodeId)
  disposeClaspGestureNode(nodeId)
}

/**
 * Dispose all CLASP connections
 */
export function disposeAllClaspConnections(): void {
  for (const sub of nodeSubscriptions.values()) {
    try { sub.unsubscribe() } catch { /* ignore */ }
  }
  // Dispose all video/gesture state
  for (const nodeId of videoReceiveState.keys()) {
    disposeClaspVideoReceiveNode(nodeId)
  }
  for (const nodeId of videoSendState.keys()) {
    disposeClaspVideoSendNode(nodeId)
  }
  for (const nodeId of gestureState.keys()) {
    disposeClaspGestureNode(nodeId)
  }
  videoReceiveState.clear()
  videoSendState.clear()
  gestureState.clear()

  for (const [, connection] of claspConnections) {
    disconnect(connection)
  }
  claspConnections.clear()
  nodeSubscriptions.clear()
  claspState.clear()
}

/**
 * GC CLASP node state for nodes no longer in the graph (per-node removal). Reuses
 * `disposeClaspNode` (unsubscribes, disconnects orphaned connections, clears the
 * state cache, disposes video/gesture media). Without this, removing a clasp
 * subscribe/video node mid-session leaked its subscription + media state until
 * stop(). `claspConnections` is keyed by connectionId and reclaimed by
 * `disposeClaspNode` once a connection has no subscribers left.
 */
export function gcClaspState(validNodeIds: Set<string>): void {
  const ids = new Set<string>([
    ...nodeSubscriptions.keys(),
    ...videoReceiveState.keys(),
    ...videoSendState.keys(),
    ...gestureState.keys(),
  ])
  // claspState keys are `${nodeId}:...`; recover the node ids.
  for (const key of claspState.keys()) ids.add(key.split(':')[0])
  for (const connection of claspConnections.values()) {
    for (const id of connection.subscribers) ids.add(id)
  }
  for (const id of ids) if (!validNodeIds.has(id)) disposeClaspNode(id)
}

/**
 * Get connection status for debugging
 */
export function getClaspConnectionStatus(): Map<string, { status: string; session: string | null; subscribers: number }> {
  const status = new Map<string, { status: string; session: string | null; subscribers: number }>()
  for (const [id, connection] of claspConnections) {
    status.set(id, {
      status: connection.status,
      session: connection.client?.session ?? null,
      subscribers: connection.subscribers.size,
    })
  }
  return status
}

// ============================================================================
// Export all executors
// ============================================================================

// CLASP state cleanup is registered with the engine's lifecycle loop by the eager
// `./claspRuntime` facade (so this heavy module can stay lazily loaded); hand it the real
// functions now that we're loaded.
_setClaspModule({
  disposeClaspNode,
  disposeAllClaspConnections,
  gcClaspState,
  getClaspConnectionStatus,
})
