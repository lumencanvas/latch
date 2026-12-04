/**
 * The lookups the engine builds once per graph change and reads every frame: nodes by id, the wires
 * into each node, each node's sources, each node's wired outputs, and the run order (Kahn's
 * topological sort). Also how a node's inputs are read from those wires. Out of the engine class
 * (refactor 3.2).
 */
import type { Node, Edge } from '@vue-flow/core'
import type { NodeDefinition } from '@/stores/nodes'
import { coerceToPortType } from './context'

export interface GraphIndex {
  nodeById: Map<string, Node>
  /** target node id → the edges into it (every frame reads a node's inputs through this). */
  edgesByTarget: Map<string, Edge[]>
  /** target nodeId → source nodeIds (incoming adjacency), for dirty-mode change propagation. */
  sourcesByTarget: Map<string, string[]>
  /** source nodeId → its output port ids that have a wire (ExecutionContext.connectedOutputs). */
  wiredOutputs: Map<string, Set<string>>
  executionOrder: string[]
  /** Nodes with a wire into a feedback input: dirty mode always runs them (the change came last frame). */
  feedbackTargets: Set<string>
}

/** Whether a wire goes into a feedback input (`PortDefinition.feedback`), given the graph's nodes. */
export type IsFeedbackEdge = (edge: Edge, nodeById: ReadonlyMap<string, Node>) => boolean

export function buildGraphIndex(nodes: Node[], edges: Edge[], isFeedback?: IsFeedbackEdge): GraphIndex {
  // The id->node lookup lets executeFrame() resolve nodes in O(1) instead of an O(n) Array.find()
  // per node (O(n^2) per frame).
  const nodeById = new Map(nodes.map((n) => [n.id, n]))
  // Incoming adjacency (target -> sources) for dirty-mode change propagation, and the edges
  // themselves for reading inputs (a scan of every edge per node made each frame O(nodes × edges)).
  const sourcesByTarget = new Map<string, string[]>()
  const edgesByTarget = new Map<string, Edge[]>()
  for (const edge of edges) {
    const into = edgesByTarget.get(edge.target)
    if (into) into.push(edge)
    else edgesByTarget.set(edge.target, [edge])
  }
  for (const edge of edges) {
    const arr = sourcesByTarget.get(edge.target)
    if (arr) arr.push(edge.source)
    else sourcesByTarget.set(edge.target, [edge.source])
  }
  const wiredOutputs = new Map<string, Set<string>>()
  for (const edge of edges) {
    if (!edge.sourceHandle) continue
    const set = wiredOutputs.get(edge.source)
    if (set) set.add(edge.sourceHandle)
    else wiredOutputs.set(edge.source, new Set([edge.sourceHandle]))
  }
  const feedback = isFeedback ? (e: Edge) => isFeedback(e, nodeById) : undefined
  const feedbackTargets = new Set(feedback ? edges.filter(feedback).map((e) => e.target) : [])
  return { nodeById, edgesByTarget, sourcesByTarget, wiredOutputs, executionOrder: topologicalSort(nodes, edges, feedback), feedbackTargets }
}

/**
 * The run order, by Kahn's algorithm. Wires into feedback inputs don't count, so they may close a
 * loop. Nodes on any other cycle, and those after them, are left out (with a warning).
 */
export function topologicalSort(nodes: readonly Node[], edges: readonly Edge[], isFeedback?: (edge: Edge) => boolean): string[] {
  // Build adjacency list and in-degree count
  const inDegree = new Map<string, number>()
  const adjacency = new Map<string, string[]>()

  // Initialize
  for (const node of nodes) {
    inDegree.set(node.id, 0)
    adjacency.set(node.id, [])
  }

  // Build graph from edges
  for (const edge of edges) {
    if (isFeedback?.(edge)) continue // read from the previous frame: no ordering constraint
    const neighbors = adjacency.get(edge.source) ?? []
    neighbors.push(edge.target)
    adjacency.set(edge.source, neighbors)

    const degree = inDegree.get(edge.target) ?? 0
    inDegree.set(edge.target, degree + 1)
  }

  // Find all nodes with no incoming edges
  const queue: string[] = []
  for (const [nodeId, degree] of inDegree) {
    if (degree === 0) {
      queue.push(nodeId)
    }
  }

  // Process queue
  const result: string[] = []
  while (queue.length > 0) {
    const nodeId = queue.shift()!
    result.push(nodeId)

    const neighbors = adjacency.get(nodeId) ?? []
    for (const neighbor of neighbors) {
      const degree = (inDegree.get(neighbor) ?? 1) - 1
      inDegree.set(neighbor, degree)
      if (degree === 0) {
        queue.push(neighbor)
      }
    }
  }

  // Check for cycles
  if (result.length !== nodes.length) {
    console.warn('Graph contains cycles, some nodes will not be executed')
  }

  return result
}

/**
 * A node's inputs, read from the outputs at the other end of its wires. Each value is coerced to its
 * port's declared type at the boundary (the connection matrix promises number/boolean/string
 * coercion the engine otherwise never performed); a `multiple` input collects every wire.
 */
export function readNodeInputs(
  edgesInto: readonly Edge[],
  nodeOutputs: ReadonlyMap<string, ReadonlyMap<string, unknown>>,
  targetDef: NodeDefinition | undefined
): Map<string, unknown> {
  const inputs = new Map<string, unknown>()

  // The edges that target this node (in their original order, so the last wire still wins)
  for (const edge of edgesInto) {
    if (edge.targetHandle && edge.sourceHandle) {
      const sourceOutputs = nodeOutputs.get(edge.source)
      if (sourceOutputs) {
        const value = sourceOutputs.get(edge.sourceHandle)
        if (value !== undefined) {
          const port = targetDef?.inputs.find((p) => p.id === edge.targetHandle)
          const coerced = coerceToPortType(value, port?.type)
          if (port?.multiple) {
            // A `multiple` input collects every connected wire (e.g. scene-3d
            // `objects`) instead of the last edge silently winning.
            const prev = inputs.get(edge.targetHandle) as unknown[] | undefined
            const items = Array.isArray(coerced) ? coerced : [coerced]
            inputs.set(edge.targetHandle, prev ? [...prev, ...items] : items)
          } else {
            inputs.set(edge.targetHandle, coerced)
          }
        }
      }
    }
  }

  return inputs
}
