/**
 * Subflow expansion (SUBFLOW_REBUILD_SPEC §3, SUBFLOW_RUNTIME_2026-11 §4): before the engine sorts
 * a graph, every subflow instance is replaced by the nodes of the subflow it points at, so the
 * engine runs one flat graph: async nodes, timing, dirty mode, per-node state and GC all work
 * inside subflows exactly as outside.
 *
 * Expanded nodes get instance-qualified ids, `${instanceId}/${innerId}` (nested: `a/b/c`), so two
 * instances of one subflow never share state, and deleting an instance drops its nodes' state
 * through the normal GC. Node ids are opaque everywhere else: nothing may split one on `/`.
 *
 * Wires across the boundary are rewritten: a wire into the instance's input port goes into the
 * subflow's Subflow Input node for that port (handle `value`); a wire out of an output port comes
 * from its Subflow Output node. Those two nodes just pass the value through. Inner node data is
 * used as it is (never rebuilt from defaults), so a code node the import trust prompt disabled
 * stays disabled inside a subflow.
 *
 * Pure: runs when the graph changes, never per frame; the same input gives the same output.
 */
import type { Node, Edge } from '@vue-flow/core'

export const SUBFLOW_INSTANCE_TYPE = 'subflow'
/** Deeper than this is almost certainly a mistake (and keeps a broken file from blowing the stack). */
export const MAX_SUBFLOW_DEPTH = 8
/**
 * Most nodes an expansion may make. Depth alone doesn't bound it: each level multiplies, so a
 * 64-node file (6 levels of 8 instances) made two million nodes and hung the tab. Past this,
 * further instances stay unexpanded and say so.
 */
export const MAX_EXPANDED_NODES = 5000

/** What expansion needs of a subflow (a FlowState has all of it). */
export interface SubflowSource {
  id: string
  nodes: Node[]
  edges: Edge[]
  subflowInputs: ReadonlyArray<{ id: string; nodeId: string }>
  subflowOutputs: ReadonlyArray<{ id: string; nodeId: string }>
}

export type SubflowResolver = (subflowId: string) => SubflowSource | undefined

export interface ExpandedGraph {
  nodes: Node[]
  edges: Edge[]
  /**
   * Every expanded node's id → the subflow and node it comes from, for what is kept per node
   * beyond the frame (writes back to the node, picked files and devices): they belong to the node in
   * its subflow, shared by every instance, as its settings are.
   */
  origin: Map<string, { flowId: string; nodeId: string }>
  /** Every expanded node's id → the visible (top-level) instance it belongs to. */
  owner: Map<string, string>
  /** Each visible instance's output ports: port id → the expanded Subflow Output node feeding it. */
  instanceOutputs: Map<string, Map<string, string>>
}

const isInstance = (n: Node) => n.data?.nodeType === SUBFLOW_INSTANCE_TYPE

/** Port records from a file are untrusted: keep only well-formed ones. */
const goodPorts = (list: unknown): Array<{ id: string; nodeId: string }> =>
  Array.isArray(list) ? list.filter((p): p is { id: string; nodeId: string } => !!p && typeof p.id === 'string' && typeof p.nodeId === 'string') : []

/** Why an instance can't be expanded ('' when it can). */
function expandError(subflowId: unknown, flow: SubflowSource | undefined, path: readonly string[]): string {
  if (typeof subflowId !== 'string' || !subflowId) return 'Choose a subflow for this node (or make one: select nodes, then Ctrl+G)'
  if (!flow) return 'Subflow not found: it was deleted, or the file that had it was not imported'
  if (path.includes(subflowId)) return "A subflow can't contain itself"
  if (path.length >= MAX_SUBFLOW_DEPTH) return `Subflows are nested more than ${MAX_SUBFLOW_DEPTH} deep`
  return ''
}

export function expandGraph(
  nodes: Node[],
  edges: Edge[],
  getSubflow: SubflowResolver,
  path: readonly string[] = [],
  budget: { left: number } = { left: MAX_EXPANDED_NODES },
): ExpandedGraph {
  const owner = new Map<string, string>()
  const instanceOutputs = new Map<string, Map<string, string>>()
  const origin = new Map<string, { flowId: string; nodeId: string }>()
  if (!nodes.some(isInstance)) {
    budget.left -= nodes.length
    return { nodes, edges, owner, instanceOutputs, origin }
  }

  const outNodes: Node[] = []
  const outEdges: Edge[] = []
  const inPorts = new Map<string, Map<string, string>>()
  const outPorts = new Map<string, Map<string, string>>()

  for (const n of nodes) {
    if (!isInstance(n)) {
      outNodes.push(n)
      budget.left--
      continue
    }
    const subflowId = n.data?.subflowId
    const flow = typeof subflowId === 'string' ? getSubflow(subflowId) : undefined
    const error = budget.left <= 0
      ? `Too big to run: the subflows here would make more than ${MAX_EXPANDED_NODES} nodes`
      : expandError(subflowId, flow, path)
    if (error || !flow) {
      // Stays in the graph as itself; its executor reports the error on the node.
      outNodes.push({ ...n, data: { ...n.data, _expandError: error } })
      continue
    }
    const inner = expandGraph(flow.nodes, flow.edges, getSubflow, [...path, flow.id], budget)
    const q = (id: string) => `${n.id}/${id}`
    const innerIds = new Set<string>()
    for (const m of inner.nodes) {
      const id = q(m.id)
      innerIds.add(id)
      outNodes.push({ ...m, id })
      owner.set(id, n.id)
      origin.set(id, inner.origin.get(m.id) ?? { flowId: flow.id, nodeId: m.id })
    }
    for (const e of inner.edges) outEdges.push({ ...e, id: q(e.id), source: q(e.source), target: q(e.target) })
    const ports = (list: unknown) =>
      new Map(goodPorts(list).map((p) => [p.id, q(p.nodeId)] as const).filter(([, id]) => innerIds.has(id)))
    inPorts.set(n.id, ports(flow.subflowInputs))
    const outs = ports(flow.subflowOutputs)
    outPorts.set(n.id, outs)
    instanceOutputs.set(n.id, outs)
  }

  for (const e of edges) {
    const fromInstance = outPorts.get(e.source)
    const toInstance = inPorts.get(e.target)
    if (!fromInstance && !toInstance) {
      outEdges.push(e)
      continue
    }
    const source = fromInstance ? (e.sourceHandle ? fromInstance.get(e.sourceHandle) : undefined) : e.source
    const target = toInstance ? (e.targetHandle ? toInstance.get(e.targetHandle) : undefined) : e.target
    if (!source || !target) continue // a port the subflow no longer has
    outEdges.push({
      ...e,
      source,
      target,
      sourceHandle: fromInstance ? 'value' : e.sourceHandle,
      targetHandle: toInstance ? 'value' : e.targetHandle,
    })
  }

  return { nodes: outNodes, edges: outEdges, owner, instanceOutputs, origin }
}
