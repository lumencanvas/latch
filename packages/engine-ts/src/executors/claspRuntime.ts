/**
 * The CLASP executors, loaded when a CLASP node first runs: `./clasp` brings `@clasp-to/core`, the
 * video chunker and the connections store with it. Their cleanup is here, since the engine's
 * lifecycles are registered as this package loads: `./clasp` hands its functions over
 * (`_setClaspModule`), and until then there's nothing to clean up.
 */

import { defineLifecycle } from '@/engine/nodeState'
import type { NodeExecutorFn } from '@/engine/ExecutionEngine'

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
