/**
 * The engines the app can run on: each a kit dropped in here, one of them chosen for the page.
 *
 * An engine is an `ExecutionEngine`: it takes the graph, runs frames, and answers for outputs. The
 * TypeScript one is that class itself, with every node's TypeScript executor; the Rust one
 * (`hybrid/`) extends it, running what it can in the core and the rest with those executors. A
 * kit of your own registers the same way, before the app starts (`appMain.ts`).
 */
import { ExecutionEngine, setEngineFactory } from './ExecutionEngine'

export interface EngineKit {
  /** What `?engine=` names, and what the choice is kept as. */
  readonly id: string
  readonly name: string
  create(): ExecutionEngine
}

const kits = new Map<string, EngineKit>()
const KEPT = 'latch.engine'

/** Add an engine (or replace one of the same id). */
export function registerEngine(kit: EngineKit): void {
  kits.set(kit.id, kit)
}

export function engineKits(): readonly EngineKit[] {
  return [...kits.values()]
}

/**
 * The kit this page asks for: `?engine=<id>`, kept so a page opened or reloaded without the query
 * (the Control Panel's address has none) keeps it; else `fallback`. An id nobody registered is
 * no choice.
 */
export function chosenEngine(fallback: string): string {
  try {
    const asked = new URLSearchParams(globalThis.location?.search ?? '').get('engine')
    if (asked && kits.has(asked)) {
      globalThis.localStorage?.setItem(KEPT, asked)
      return asked
    }
    const kept = globalThis.localStorage?.getItem(KEPT)
    if (kept && kits.has(kept)) return kept
  } catch {
    // No storage: the default.
  }
  return fallback
}

/** Make the app's engine the chosen kit's. Call before anything runs. */
export function installEngine(fallback: string): void {
  const kit = kits.get(chosenEngine(fallback))
  if (kit) setEngineFactory(() => kit.create())
}

registerEngine({ id: 'ts', name: 'TypeScript', create: () => new ExecutionEngine() })
