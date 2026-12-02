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
 * A Replicator (parity plan 8.1; TouchDesigner's Replicator, Pd's `clone`) runs its subflow
 * `count` times, each copy with its own state, ids `${replicatorId}#${k}/${innerId}`. A wire into one
 * of its ports feeds that port in every copy (with Split lists on, an array gives copy k its item
 * k, round again when there are more copies than items); each output gathers the copies' values
 * into a list, in copy order: the Replicator stays in the graph as the node that does that, its
 * inputs `${port}#${k}` wired from each copy's Subflow Output. A Copy Index node inside the subflow
 * learns which copy it is in from data set here (the nearest Replicator wins when they nest).
 *
 * Pure: runs when the graph changes, never per frame; the same input gives the same output.
 */
import { PARAM_PORT_TYPES } from '@/utils/subflowDefault'
import type { Node, Edge } from '@vue-flow/core'

export const SUBFLOW_INSTANCE_TYPE = 'subflow'
export const REPLICATOR_TYPE = 'replicator'
export const COPY_INDEX_TYPE = 'copy-index'
/** Most copies a Replicator makes (the node budget below still applies). */
export const MAX_COPIES = 64
/** Node types that run a subflow (and hold `subflowId`). */
export const hostsSubflow = (nodeType: unknown): boolean => nodeType === SUBFLOW_INSTANCE_TYPE || nodeType === REPLICATOR_TYPE
/** A Replicator's copy count, as saved. */
export const copyCount = (data: Record<string, unknown> | undefined): number =>
  Math.min(MAX_COPIES, Math.max(1, Math.round(Number(data?.count ?? 4)) || 1))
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
const isReplicator = (n: Node) => n.data?.nodeType === REPLICATOR_TYPE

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

/**
 * Subflow node parameters (spec phase 6): the values set on an instance for its unwired input ports,
 * keyed by the Subflow Input node that makes each port. Only the ones set (a value in the instance's
 * data under the port's id).
 */
function instanceValues(n: Node, flow: { subflowInputs?: unknown }): Map<string, unknown> {
  const out = new Map<string, unknown>()
  const types = new Map((Array.isArray(flow.subflowInputs) ? flow.subflowInputs : []).map((p: { id?: unknown; type?: unknown }) => [p?.id, p?.type]))
  for (const p of goodPorts(flow.subflowInputs)) {
    // Only ports that have the control: a value left from when the port had another type isn't used.
    if (!PARAM_PORT_TYPES.has(String(types.get(p.id) ?? ''))) continue
    const v = n.data?.[p.id]
    if (v !== undefined && v !== null && v !== '') out.set(p.nodeId, v)
  }
  return out
}

/** A Subflow Input copy carries its instance's value for the port (`_instanceValue`). */
function withInstanceValue(m: Node, own: Map<string, unknown>): Node['data'] {
  return m.data?.nodeType === 'subflow-input' && own.has(m.id) ? { ...m.data, _instanceValue: own.get(m.id) } : m.data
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
  if (!nodes.some((n) => isInstance(n) || isReplicator(n))) {
    budget.left -= nodes.length
    return { nodes, edges, owner, instanceOutputs, origin }
  }

  const outNodes: Node[] = []
  const outEdges: Edge[] = []
  const inPorts = new Map<string, Map<string, string>>()
  const outPorts = new Map<string, Map<string, string>>()
  /** A Replicator's ports: port id → the Subflow Input (or Output) node in each copy. */
  const repIn = new Map<string, Map<string, string[]>>()

  for (const n of nodes) {
    if (isReplicator(n)) {
      expandReplicator(n)
      continue
    }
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
    const own = instanceValues(n, flow)
    for (const m of inner.nodes) {
      const id = q(m.id)
      innerIds.add(id)
      outNodes.push({ ...m, id, data: withInstanceValue(m, own) })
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

  function expandReplicator(n: Node): void {
    const subflowId = n.data?.subflowId
    const flow = typeof subflowId === 'string' ? getSubflow(subflowId) : undefined
    const count = copyCount(n.data)
    let error = expandError(subflowId, flow, path)
    if (!error && flow && budget.left < count * Math.max(1, flow.nodes.length)) {
      error = `Too big to run: ${count} copies would make more than ${MAX_EXPANDED_NODES} nodes`
    }
    // It stays in the graph either way: it gathers the copies' outputs, or reports the error.
    // `_copies`: how many copies this expansion made, which is what its lists gather (an override of
    // Copies doesn't re-expand the graph, so the executor must not read the control).
    outNodes.push({ ...n, data: { ...n.data, _expandError: error || undefined, _copies: error ? 0 : count } })
    budget.left--
    if (error || !flow) return
    const spread = n.data?.spread !== false
    const inPortNodes = new Set(goodPorts(flow.subflowInputs).map((p) => p.nodeId))
    const own = instanceValues(n, flow)
    const ins = new Map<string, string[]>()
    for (let k = 0; k < count; k++) {
      const inner = expandGraph(flow.nodes, flow.edges, getSubflow, [...path, flow.id], budget)
      const q = (id: string) => `${n.id}#${k}/${id}`
      const ids = new Set<string>()
      for (const m of inner.nodes) {
        const id = q(m.id)
        ids.add(id)
        let data = withInstanceValue(m, own)
        if (data?.nodeType === COPY_INDEX_TYPE && data._copyIndex === undefined) data = { ...data, _copyIndex: k, _copyCount: count }
        if (spread && data?.nodeType === 'subflow-input' && inPortNodes.has(m.id)) data = { ...data, _spreadIndex: k }
        outNodes.push({ ...m, id, data })
        owner.set(id, n.id)
        origin.set(id, inner.origin.get(m.id) ?? { flowId: flow.id, nodeId: m.id })
      }
      for (const e of inner.edges) outEdges.push({ ...e, id: q(e.id), source: q(e.source), target: q(e.target) })
      for (const p of goodPorts(flow.subflowInputs)) {
        if (!ids.has(q(p.nodeId))) continue
        const list = ins.get(p.id) ?? []
        list.push(q(p.nodeId))
        ins.set(p.id, list)
      }
      // Each copy's Subflow Output feeds the Replicator's `${port}#${k}`: it makes the list.
      for (const p of goodPorts(flow.subflowOutputs)) {
        if (!ids.has(q(p.nodeId))) continue
        outEdges.push({ id: `${n.id}#${k}:${p.id}`, source: q(p.nodeId), sourceHandle: 'value', target: n.id, targetHandle: `${p.id}#${k}` } as Edge)
      }
    }
    repIn.set(n.id, ins)
  }

  for (const e of edges) {
    const fromInstance = outPorts.get(e.source)
    const toInstance = inPorts.get(e.target)
    const toReplicator = repIn.get(e.target)
    if (toReplicator) {
      // Into a Replicator's port: the same wire into every copy's Subflow Input for it.
      const source = fromInstance ? (e.sourceHandle ? fromInstance.get(e.sourceHandle) : undefined) : e.source
      const targets = e.targetHandle ? toReplicator.get(e.targetHandle) : undefined
      if (!source || !targets) continue
      targets.forEach((target, k) => outEdges.push({ ...e, id: `${e.id}#${k}`, source, target, sourceHandle: fromInstance ? 'value' : e.sourceHandle, targetHandle: 'value' }))
      continue
    }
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
