/**
 * Which flow a node is in, for services that keep things per node beyond Stop (picked files,
 * save targets, serial ports, Stream Decks, Store scopes). Node files can't import the flows
 * store, so it is reached lazily here.
 *
 * Why it matters: node ids are kept when a flow file is imported, so two flows can hold nodes with
 * the same id. Resources are therefore keyed by flow AND node, and checked on use, so a node in an
 * imported flow can never reach a file or device picked in another flow by reusing an id. Flow ids
 * are re-assigned on import when they clash, so they can't be borrowed.
 */

export interface FlowsLike {
  activeFlowId: string | null
  flows: ReadonlyArray<{ id: string; nodes: ReadonlyArray<{ id: string }> }>
}

let flows: FlowsLike | null = null
let loading = false

function flowsStore(): FlowsLike | null {
  if (flows) return flows
  if (!loading) {
    loading = true
    void import('@/stores/flows')
      .then((m) => { flows ??= m.useFlowsStore() as unknown as FlowsLike })
      .catch(() => {})
      .finally(() => { loading = false })
  }
  return null
}

/** The flow holding `nodeId` (the active flow first, where the engine runs and clicks happen); null while unknown. */
export function flowOfNode(nodeId: string): string | null {
  const s = flowsStore()
  if (!s) return null
  const active = s.flows.find((f) => f.id === s.activeFlowId)
  if (active?.nodes.some((n) => n.id === nodeId)) return active.id
  return s.flows.find((f) => f.nodes.some((n) => n.id === nodeId))?.id ?? null
}

/** The key a per-node resource is kept under: flow and node. Null while the flows store is unknown. */
export function resourceKey(nodeId: string): string | null {
  const flow = flowOfNode(nodeId)
  return flow ? `${flow}:${nodeId}` : null
}

/** Does `key` (from resourceKey) still name a node in some flow? Unknown store: assume yes. */
export function resourceAlive(key: string): boolean {
  const s = flowsStore()
  if (!s) return true
  const i = key.indexOf(':')
  const flow = s.flows.find((f) => f.id === key.slice(0, i))
  return !!flow?.nodes.some((n) => n.id === key.slice(i + 1))
}

/**
 * resourceKey for code that can wait (the pickers behind node buttons): loads the flows store if
 * nothing has asked for it yet, so the first click after a reload works. The app has already loaded
 * the module, so this settles at once and the click's user activation survives.
 */
export async function resourceKeyAsync(nodeId: string): Promise<string | null> {
  if (!flows) {
    const m = await import('@/stores/flows')
    flows ??= m.useFlowsStore() as unknown as FlowsLike
  }
  return resourceKey(nodeId)
}

/** Test seam: use a plain object as the flows store. */
export function __setFlowsForTest(fake: FlowsLike | null): void {
  flows = fake
  loading = false
}
