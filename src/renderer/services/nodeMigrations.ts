/**
 * Per-node data migration (EXTENSIBILITY §10): where the load and save paths learn each node
 * type's current data version and its `migrate()`.
 *
 * A leaf module on purpose: the flows store and persistence can't import the node registry (it
 * pulls in every node), so the registry plugs its specs in here when it loads
 * (`setNodeMigrationSource` in nodeRegistry.ts). Until then, and for types it doesn't know
 * (custom nodes, tests), every type is at version 1 with nothing to migrate.
 *
 * Saved nodes carry the version they were written at: `version` in a .latch file's node record,
 * `nodeVersion` on a node kept in IndexedDB. Nodes saved before migration was wired have neither
 * and count as version 1, which they are: no node was past version 1 then.
 */
export interface NodeMigrationSpec {
  readonly version?: number
  readonly migrate?: (data: Record<string, unknown>, from: number) => Record<string, unknown>
  /** Data a new node of the type starts with (e.g. ports that follow its data). */
  readonly initialData?: () => Record<string, unknown>
}

let source: (type: string) => NodeMigrationSpec | undefined = () => undefined

export function setNodeMigrationSource(fn: ((type: string) => NodeMigrationSpec | undefined) | null): void {
  source = fn ?? (() => undefined)
}

/** The data version a node of `type` is saved at now. */
export function currentNodeVersion(type: string): number {
  const v = source(type)?.version
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1
}

/** What a new node of `type` starts with, before the caller's own data (empty for most). */
export function nodeInitialData(type: string): Record<string, unknown> {
  try {
    return source(type)?.initialData?.() ?? {}
  } catch {
    return {}
  }
}
/** The node type's `migrate()`, if it has one. */
export function nodeMigrate(type: string): NodeMigrationSpec['migrate'] {
  return source(type)?.migrate
}

/** A saved version stamp, or 1 when it's missing or malformed. */
export function savedVersion(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1
}

/**
 * The version to stamp on a node being saved. A placeholder keeps the version its data was written
 * at (`_savedVersion`); so does a node whose data came from a newer LATCH than this one (it was
 * never migrated here, and stamping it down would have that newer LATCH migrate it again).
 */
export function versionToSave(type: string, data: Record<string, unknown>): number {
  const saved = savedVersion(data._savedVersion)
  if (data._unknownType === true || !type) return saved
  // `_savedVersion` is set only on data not migrated here: from a newer LATCH (above current), or
  // whose migrate() failed (below it). Either way it is saved as it came, so a later LATCH (or a
  // fixed migrate) still migrates it, rather than taking old data for current.
  return data._savedVersion === undefined ? currentNodeVersion(type) : saved
}
