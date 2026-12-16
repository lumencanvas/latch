/**
 * Every node's own stories (`node.vectors.ts` beside its `node.ts`), by node id, for the runners
 * that record vectors: the grid (tests/unit/vectors/grid.test.ts) runs them, and the flow recorder
 * (flows.test.ts) gets ready what the nodes of a flow `prepare`.
 */
import type { NodeVectors } from './vectorScenarios'

export const NODE_STORIES: Record<string, NodeVectors> = Object.fromEntries(
  Object.entries(import.meta.glob<{ default: NodeVectors }>('/src/renderer/registry/**/node.vectors.ts', { eager: true })).map(
    ([file, m]) => [file.split('/').at(-2) ?? '', m.default],
  ),
)

/** Get ready what a running flow of these node types has ready (each type's `prepare`). */
export async function prepareNodes(types: Iterable<string | undefined>): Promise<void> {
  for (const type of new Set(types)) if (type) await NODE_STORIES[type]?.prepare?.()
}
