/**
 * Which flow a node is in, for services that keep things per node beyond Stop (picked files,
 * save targets, serial ports, Stream Decks, Store scopes). Node files can't import the flows
 * store, so it is reached lazily here.
 *
 * Why it matters: node ids are kept when a flow file is imported, so two flows can hold nodes with
 * the same id. Resources are therefore keyed by flow AND node, and checked on use, so a node in an
 * imported flow can never reach a file or device picked in another flow by reusing an id.
 *
 * The flow part is not the flow's id but a token made for that flow OBJECT this session: an
 * imported flow only gets a new id when its id is taken, so a deleted flow re-imported later (or a
 * second file carrying the same id) would otherwise inherit whatever was picked in the old one.
 */

type FlowLike = { id: string; nodes: ReadonlyArray<{ id: string }> }
export interface FlowsLike {
  activeFlowId: string | null
  flows: ReadonlyArray<FlowLike>
}

/** A random token per flow object (Vue hands back the same proxy for a flow each time). */
const tokens = new WeakMap<object, string>()
let tokenSeq = 0
function tokenOf(flow: FlowLike): string {
  let t = tokens.get(flow)
  if (!t) tokens.set(flow, (t = `f${++tokenSeq}${Math.random().toString(36).slice(2, 8)}`))
  return t
}

let flows: FlowsLike | null = null
let loading = false

/**
 * Nodes running inside subflow instances (ids `instance/inner`, engine/expandGraph.ts) are in no
 * flow; the engine says which subflow node each one is. Their resources belong to that node, shared
 * by every instance, like its settings.
 */
let expanded: ReadonlyMap<string, { flowId: string; nodeId: string }> = new Map()
export function setExpandedOrigins(map: ReadonlyMap<string, { flowId: string; nodeId: string }>): void {
  expanded = map
}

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

function findFlow(s: FlowsLike, nodeId: string): FlowLike | undefined {
  const from = expanded.get(nodeId)
  if (from) return s.flows.find((f) => f.id === from.flowId)
  const active = s.flows.find((f) => f.id === s.activeFlowId)
  if (active?.nodes.some((n) => n.id === nodeId)) return active
  return s.flows.find((f) => f.nodes.some((n) => n.id === nodeId))
}

/** The id of the flow holding `nodeId` (the active flow first, where the engine runs and clicks happen); null while unknown. */
export function flowOfNode(nodeId: string): string | null {
  const s = flowsStore()
  return s ? (findFlow(s, nodeId)?.id ?? null) : null
}

/** The key a per-node resource is kept under: this session's flow token and the node. Null while unknown. */
export function resourceKey(nodeId: string): string | null {
  const s = flowsStore()
  const flow = s && findFlow(s, nodeId)
  return flow ? `${tokenOf(flow)}:${expanded.get(nodeId)?.nodeId ?? nodeId}` : null
}

/**
 * Where `nodeId` is kept: its flow's id and its own id there (for a node inside a subflow instance,
 * the subflow node's flow and its id in the subflow). For what a node keeps across reloads, like
 * Store's "This flow" values, which the flow's deletion takes with it. Null while unknown.
 */
export function placeOfNode(nodeId: string): { flowId: string; nodeId: string } | null {
  const s = flowsStore()
  const flow = s && findFlow(s, nodeId)
  return flow ? { flowId: flow.id, nodeId: expanded.get(nodeId)?.nodeId ?? nodeId } : null
}

/** Does `key` (from resourceKey) still name a node in a flow that is still here? Unknown store: assume yes. */
export function resourceAlive(key: string): boolean {
  const s = flowsStore()
  if (!s) return true
  const i = key.indexOf(':')
  const flow = s.flows.find((f) => tokenOf(f) === key.slice(0, i))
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
