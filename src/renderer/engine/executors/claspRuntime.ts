/**
 * Lightweight, eagerly-loaded facade for the CLASP executor module.
 *
 * `executors/clasp/` pulls in `@clasp-to/core`, the video chunker and the connections
 * store. Every `registry/clasp/<id>/node.ts` lazy-imports it so it stays out of the main
 * bundle — but the executor barrel (`executors/index.ts`) used to import it STATICALLY for
 * the three re-exported cleanup helpers, defeating those dynamic imports (Vite warned).
 *
 * This facade owns the barrel exports + the engine lifecycle registration instead. When
 * executors/clasp/ first loads it hands its real functions over via `_setClaspModule`; until then
 * there is no CLASP state to clean up, so every call is a no-op (and status is empty).
 */

import { defineLifecycle } from '../nodeState'
import type { NodeExecutorFn } from '../ExecutionEngine'

type ClaspModule = typeof import('./clasp')

interface ClaspModuleApi {
  disposeClaspNode: (nodeId: string) => void
  disposeAllClaspConnections: () => void
  gcClaspState: (validNodeIds: Set<string>) => void
  getClaspConnectionStatus: () => Map<string, { status: string; session: string | null; subscribers: number }>
}

let claspModule: ClaspModuleApi | null = null

/** Called once by executors/clasp/index.ts when it loads. */
export function _setClaspModule(api: ClaspModuleApi): void {
  claspModule = api
}

export function disposeClaspNode(nodeId: string): void {
  claspModule?.disposeClaspNode(nodeId)
}

/** Teardowns so far (each Stop): a call that waited for the module across one starts nothing. */
let teardowns = 0

export function disposeAllClaspConnections(): void {
  teardowns++
  claspModule?.disposeAllClaspConnections()
}

let loaded: ClaspModule | null = null

/**
 * A CLASP node's executor: `pick` from executors/clasp/, loaded on the first call and called
 * directly after that. Importing it on every call let a Stop in: Chrome runs queued tasks before
 * even a loaded module's `import()` resolves, so a click on Stop tore everything down and the
 * executor then ran anyway, making a connection that reconnected with the flow stopped. A first
 * call that loads across a Stop returns no outputs and starts nothing.
 */
export function lazyClaspExecutor(pick: (m: ClaspModule) => NodeExecutorFn): NodeExecutorFn {
  return (ctx) => {
    if (loaded) return pick(loaded)(ctx)
    const at = teardowns
    return import('./clasp').then((m) => {
      loaded = m
      return at === teardowns ? pick(m)(ctx) : new Map<string, unknown>()
    })
  }
}

export function getClaspConnectionStatus(): Map<string, { status: string; session: string | null; subscribers: number }> {
  return claspModule?.getClaspConnectionStatus() ?? new Map()
}

// CLASP state cleanup self-registers with the engine's generic lifecycle loop. Registered
// here (eager) rather than in executors/clasp/ (lazy) so the hook exists from engine start; it
// delegates to the real module once loaded.
defineLifecycle({
  label: 'clasp',
  gc: (validNodeIds) => claspModule?.gcClaspState(validNodeIds),
  disposeAll: disposeAllClaspConnections,
})
