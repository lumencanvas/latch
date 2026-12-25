/**
 * The browser app on the Rust core (docs/agents/plans/BROWSER_CORE_2026-12-24.md), unless the
 * TypeScript engine was chosen with `?engine=ts` (kept in `localStorage['latch.engine']`).
 */
import { setEngineFactory } from '../ExecutionEngine'
import { HybridEngine } from './HybridEngine'
import { rustCoreChosen } from './core'

export { HybridEngine } from './HybridEngine'
export { loadCore, rustCoreChosen } from './core'
export { engineInUse, coreTypeCount } from './status'

/** Make the app's engine the hybrid one unless this page chose the TypeScript engine. Call before anything runs. */
export function useChosenEngine(): void {
  if (rustCoreChosen()) setEngineFactory(() => new HybridEngine())
}
