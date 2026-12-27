/**
 * The built-in nodes' TypeScript executors, for an engine to run.
 *
 * A node.ts may carry its executor: that's in the app from the start. The rest are in the
 * TypeScript engine's package (`packages/engine-ts`), a chunk of its own. The Rust core runs those
 * nodes itself, so a page on it never fetches the chunk; an engine does when it has to run one: the
 * TypeScript engine, a type set to run in TypeScript, or a core that didn't load. This is the one
 * place the app imports the package (eslint.config.js holds it to that).
 */
import type { ExecutionEngine } from './ExecutionEngine'
import { deferredNodeIds, nodeSpecs } from '@/registry/nodeRegistry'

/** Give `engine` every built-in's executor: those here now, the rest when it first needs one. */
export function provideBuiltins(engine: ExecutionEngine): void {
  for (const [type, spec] of Object.entries(nodeSpecs)) {
    if (spec.executor) engine.registerExecutor(type, spec.executor, { deferred: deferredNodeIds.has(type) })
  }
  engine.provideExecutors({
    has: (type) => type in nodeSpecs && !nodeSpecs[type].executor,
    deferred: deferredNodeIds,
    load: async () => (await import('@latch/engine-ts')).executors,
  })
}
