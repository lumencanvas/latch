/**
 * The TypeScript engine's nodes: every built-in's executor, in TypeScript, where the Rust core has
 * its own. A chunk of its own, fetched when something needs it (`engine/tsNodes.ts` in the app).
 *
 * `nodes/<category>/<id>.ts` exports the whole node: its declaration, which is the app's
 * (`registry/<category>/<id>/node.ts`), with the executor.
 */
import type { NodeSpec } from '@/engine/defineNode'
import type { NodeExecutorFn } from '@/engine/ExecutionEngine'

const modules = import.meta.glob<NodeSpec>('./nodes/*/*.ts', { eager: true, import: 'default' })

/** Each node by its type. */
export const nodes: Readonly<Record<string, NodeSpec>> = Object.fromEntries(
  Object.entries(modules).map(([path, spec]) => {
    if (!spec?.executor) throw new Error(`[engine-ts] ${path} has no node with an executor as its default export`)
    return [spec.definition.id, spec]
  }),
)

/** Each node's executor, by its type. */
export const executors: Readonly<Record<string, NodeExecutorFn>> = Object.fromEntries(
  Object.entries(nodes).map(([type, spec]) => [type, spec.executor]),
)
