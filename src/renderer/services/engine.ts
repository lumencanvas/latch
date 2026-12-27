/**
 * The engine this page runs flows on: one, made when it's first asked for and handed the app's stores.
 * It's the TypeScript one until `installEngine` says otherwise.
 */
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import type { EngineApp } from '@/engine/app'
import { chosenEngine, engineKit } from '@/engine/engines'
import { engineApp } from '@/stores/engineApp'

let engine: ExecutionEngine | null = null
let create = (app: EngineApp): ExecutionEngine => new ExecutionEngine(app)

/** Run on the engine this page chose, else on `fallback`. Call before anything runs. */
export function installEngine(fallback: string): void {
  const kit = engineKit(chosenEngine(fallback))
  if (kit) create = (app) => kit.create(app)
}

export function getExecutionEngine(): ExecutionEngine {
  engine ??= create(engineApp())
  return engine
}
