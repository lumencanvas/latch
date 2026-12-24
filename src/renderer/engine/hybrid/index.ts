/**
 * The browser app on the Rust core (docs/agents/plans/BROWSER_CORE_2026-12-24.md): asked for with
 * `?engine=rust` or `localStorage['latch.engine'] = 'rust'`, until it's the default.
 */
import { setEngineFactory } from '../ExecutionEngine'
import { HybridEngine } from './HybridEngine'
import { rustCoreAsked } from './core'

export { HybridEngine } from './HybridEngine'
export { loadCore, rustCoreAsked } from './core'

/** Make the app's engine the hybrid one if this page asked for it. Call before anything runs. */
export function useRustCoreIfAsked(): void {
  if (rustCoreAsked()) setEngineFactory(() => new HybridEngine())
}
