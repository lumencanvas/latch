/**
 * The Rust core as one of the app's engines (docs/agents/plans/BROWSER_CORE_2026-12-24.md), and
 * the default; `?engine=ts` chooses the TypeScript engine (`engine/engines.ts`).
 */
import { chosenEngine, installEngine, registerEngine } from '../engines'
import { HybridEngine } from './HybridEngine'

export { HybridEngine } from './HybridEngine'
export { loadCore } from './core'
export { engineInUse, coreTypes } from './status'
export { runInTypeScript, typesInTypeScript } from './placement'

registerEngine({ id: 'rust', name: 'Rust core', create: () => new HybridEngine() })

/** Whether this page runs on the Rust core: yes, unless another engine was chosen. */
export const rustCoreChosen = (): boolean => chosenEngine('rust') === 'rust'

/** Make the app's engine the one this page chose. Call before anything runs. */
export const useChosenEngine = (): void => installEngine('rust')
