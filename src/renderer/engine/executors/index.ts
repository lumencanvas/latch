/**
 * Node executors registry
 * Each executor is a function that takes an ExecutionContext and returns outputs
 */

import type { NodeExecutorFn } from '../ExecutionEngine'
// From the lightweight facade, NOT './clasp' — a static import here would pull @clasp-to/core
// into the main bundle and defeat the clasp nodes' lazy `import('@/engine/executors/clasp')`.
import { disposeClaspNode, disposeAllClaspConnections, getClaspConnectionStatus } from './claspRuntime'
import { disposeMqttNode, disposeAllMqttNodes, gcMqttState } from './mqtt'
import { disposeWebSocketNode, disposeAllWebSocketNodes, gcWebSocketState } from './websocket'
import { disposeHttpNode, disposeAllHttpNodes, gcHttpState } from './http'
import { gcEmulationState, disposeAllEmulationNodes } from './emulation'
import { colocatedExecutors } from '@/registry/nodeRegistry'

// Re-export CLASP utilities for external use
export { disposeClaspNode, disposeAllClaspConnections, getClaspConnectionStatus }

// Re-export new connection executor utilities
export { disposeMqttNode, disposeAllMqttNodes, gcMqttState }
export { disposeWebSocketNode, disposeAllWebSocketNodes, gcWebSocketState }
export { disposeHttpNode, disposeAllHttpNodes, gcHttpState }

// Re-export emulation executor state cleanup
export { gcEmulationState, disposeAllEmulationNodes }

// Re-export the extracted node-group modules so the public barrel
// (@/engine/executors) keeps exposing their executors + state stores.
export * from './input'
// `smooth` (def + executor + its `smoothState` store) is co-located; re-export the
// store + executor so the governed public-export contract still resolves them here.
export { smoothState, smoothExecutor } from '@/registry/math/smooth/node'
export * from './logic'
export * from './timing'
export * from './debug'
export * from './rag'
export * from './webllm'

// ============================================================================
// Registry
// ============================================================================

export const builtinExecutors: Record<string, NodeExecutorFn> = {
  // Every built-in node (all 241) is co-located at registry/<cat>/<node>/node.ts and
  // registers its executor here via the glob (Phase 6 complete).
  // The subflow instance (`registry/subflows/subflow`) included: expansion replaces it before
  // the engine runs, so its executor only reports why an instance couldn't be expanded.
  ...colocatedExecutors,
}
