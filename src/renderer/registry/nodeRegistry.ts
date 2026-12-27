/**
 * Every built-in node's declaration, collected from its `registry/<cat>/<node>/node.ts` (or a family's
 * `nodes.ts`). Adding a node is adding that file: there is no list to edit.
 *
 * Under `src/renderer` so Vite's `import.meta.glob` and its relative pattern resolve.
 */

import { defineNode, type NodeDeclaration } from '@/engine/defineNode'
import { registerNodeActions } from '@/engine/nodeActions'
import { setNodeMigrationSource } from '@/services/nodeMigrations'
// Side-effect: gives `defineNode` its model-list resolver (AIInference calls `setModelSelectResolver`
// as it loads). It imports no store or registry, so there's no cycle. Vite puts the eager glob's
// imports ahead of this one, so a node.ts may be read before the resolver is there: the pass below
// defines the nodes with `models` again.
import '@/services/ai/AIInference'

// Eager so the registry is ready synchronously at import. `import: 'default'` pulls each
// file's default export: a single `defineNode(...)` from a `node.ts`, OR a `defineNodes([...])`
// ARRAY (a one-file node family) from a `nodes.ts`. Arrays are flattened below, so "one unit
// registers many nodes" needs no special casing downstream. A file with only named exports
// yields `undefined` and is flagged (the default-export guard).
const isValidSpec = (s: unknown): s is NodeDeclaration =>
  !!s && typeof s === 'object' && !!(s as NodeDeclaration).definition

/**
 * Flatten + validate the glob's module defaults into a spec-by-id map. A default may be a
 * single declaration (a `node.ts`) or an array of them (a `nodes.ts` family) — arrays are
 * flattened, and the dup-id / missing-default guards apply per spec. Pure + exported so the
 * multi-node-unit guard test can exercise it with fixtures without a real registry file.
 */
export function collectSpecs(modules: Record<string, NodeDeclaration | NodeDeclaration[] | undefined>): {
  specsById: Record<string, NodeDeclaration>
  duplicateIds: string[]
  missingDefault: string[]
} {
  const specsById: Record<string, NodeDeclaration> = {}
  const duplicateIds: string[] = []
  const missingDefault: string[] = []
  // Deterministic order so any error message / iteration is stable.
  for (const path of Object.keys(modules).sort()) {
    const def = modules[path]
    const specs = Array.isArray(def) ? def : [def]
    // A missing default, a malformed spec, or an empty `defineNodes([])` all fail loudly.
    if (specs.length === 0 || !specs.every(isValidSpec)) {
      missingDefault.push(path)
      continue
    }
    for (const spec of specs) {
      const id = spec.definition.id
      if (id in specsById) duplicateIds.push(id)
      else specsById[id] = spec
    }
  }
  return { specsById, duplicateIds, missingDefault }
}

const modules = import.meta.glob<NodeDeclaration | NodeDeclaration[]>(
  ['./**/node.ts', './**/nodes.ts'],
  { eager: true, import: 'default' },
)
const { specsById, duplicateIds, missingDefault } = collectSpecs(modules)

// Fail loudly at import (CI-caught) rather than silently dropping a node.
if (missingDefault.length > 0) {
  throw new Error(
    `[nodeRegistry] node.ts/nodes.ts without a valid default defineNode()/defineNodes() export: ${missingDefault.join(', ')}`
  )
}
if (duplicateIds.length > 0) {
  throw new Error(`[nodeRegistry] duplicate node id(s) across node.ts/nodes.ts files: ${duplicateIds.join(', ')}`)
}

// The nodes with `models`, now that the resolver is there: their model select gets its options.
for (const id of Object.keys(specsById)) {
  if (specsById[id].models?.length) specsById[id] = defineNode(specsById[id])
}

// Node actions (E5): what a `button` widget calls from its click.
for (const [id, spec] of Object.entries(specsById)) {
  if (spec.actions) registerNodeActions(id, spec.actions)
}

// Per-node data migration: load and save paths ask for each type's version and migrate().
setNodeMigrationSource((type) => specsById[type])

/** Every built-in's declaration, by its type. */
export const nodeSpecs: Readonly<Record<string, NodeDeclaration>> = specsById

/** The built-in types. */
export const colocatedNodeIds: readonly string[] = Object.keys(specsById)

/** Their definitions. */
export const colocatedDefinitions = Object.values(specsById).map((s) => s.definition)

/** Ids of the nodes whose spec sets `deferred`: the engine fire-and-latches their executors. */
export const deferredNodeIds: ReadonlySet<string> = new Set(
  Object.values(specsById)
    .filter((s) => s.deferred)
    .map((s) => s.definition.id)
)
