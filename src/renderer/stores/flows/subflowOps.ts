/**
 * Subflow edits over plain flow state (REFACTOR_PLAN 3.1): a subflow's ports and their port nodes,
 * keeping instances in step with the subflows they run, grouping nodes into a subflow and unpacking
 * an instance. The flows store's actions call these with the flows they change; nothing here reads a
 * store.
 */
import { nanoid } from 'nanoid'
import type { Node, Edge, XYPosition } from '@vue-flow/core'
import { hostsSubflow } from '@/engine/expandGraph'
import type { NodeDefinition } from '@/stores/nodes'
import type { FlowState, SubflowPort } from '@/stores/flows'
import { subflowDefault, PARAM_PORT_TYPES } from '@/utils/subflowDefault'
import { subflowParamControls } from '@/services/flowDoc'

/** Room between a subflow's port nodes and the nodes they connect to (wider than a node). */
const SUBFLOW_PORT_GAP = 340

/**
 * Wires removed from subflow instances because their port went, by flow. When the port comes back
 * (undoing its removal inside the subflow, or switching the node back), so do they, if both their
 * ends are there. `waiting`: the wire is out and its port was missing at the last sync, so the port
 * coming back brings it back; a wire back some other way (an undo step) is kept, not waiting, so
 * that it can wait again if it goes with its port again. `alongside`: the other wires into its
 * input when it was removed; a single-wire input wired anew since is left as it is.
 */
interface PrunedWire { edge: Edge; waiting: boolean; alongside: string[] }
const prunedSubflowWires = new Map<string, PrunedWire[]>()
/** Wires deleted on purpose never come back with a port. */
export function forgetPrunedWires(flowId: string, edgeIds: ReadonlySet<string>): void {
  const list = prunedSubflowWires.get(flowId)
  if (!list) return
  const left = list.filter((w) => !edgeIds.has(w.edge.id))
  if (left.length) prunedSubflowWires.set(flowId, left)
  else prunedSubflowWires.delete(flowId)
}
/** Forget every removed wire: a fresh store, as each flow the native flow recorder runs is. */
export function forgetAllPrunedWires(): void {
  prunedSubflowWires.clear()
}

/**
 * A subflow's ports come from its Subflow Input and Output nodes: one port per node, named and typed
 * by the node's Port Name and Type, in the order they had (new ones by height on the canvas). A
 * port node dropped in by hand gets its port here; a deleted one takes its port with it (and
 * syncSubflowInstances then drops wires to it). Port records from a file are rebuilt, never trusted.
 * Returns whether anything changed (the flow is then marked changed).
 */
export function syncSubflowPorts(flow: FlowState): boolean {
  let changed = false
  const rebuild = (list: unknown, type: 'subflow-input' | 'subflow-output'): SubflowPort[] => {
    const old = Array.isArray(list) ? list.filter((p): p is SubflowPort => !!p && typeof p.id === 'string') : []
    const nodes = flow.nodes.filter((n) => n.data?.nodeType === type).sort((a, b) => a.position.y - b.position.y)
    const seen = new Set<string>()
    for (const n of nodes) {
      let pid = n.data.portId
      // A node without a port id (dropped in by hand), or a copy sharing one, gets its own.
      if (typeof pid !== 'string' || !pid || seen.has(pid)) {
        pid = old.find((p) => p.nodeId === n.id && !seen.has(p.id))?.id ?? nanoid()
        n.data = { ...n.data, portId: pid }
        changed = true
      }
      seen.add(pid as string)
    }
    const fallback = type === 'subflow-input' ? 'input' : 'output'
    const portOf = (n: Node): SubflowPort => ({
      id: n.data.portId as string,
      name: String(n.data.portName || n.data.label || fallback),
      type: String(n.data.portType || 'any'),
      nodeId: n.id,
    })
    const byPort = new Map(nodes.map((n) => [n.data.portId as string, n]))
    const next: SubflowPort[] = []
    for (const p of old) {
      const n = byPort.get(p.id)
      if (n) {
        next.push(portOf(n))
        byPort.delete(p.id)
      }
    }
    for (const n of byPort.values()) next.push(portOf(n))
    if (JSON.stringify(next) !== JSON.stringify(list)) changed = true
    return next
  }
  const inputs = rebuild(flow.subflowInputs, 'subflow-input')
  const outputs = rebuild(flow.subflowOutputs, 'subflow-output')
  if (changed) {
    flow.subflowInputs = inputs
    flow.subflowOutputs = outputs
    flow.dirty = true
    flow.updatedAt = new Date()
  }
  return changed
}

/** Add a port to a subflow with its port node: inputs at the left, outputs further right. */
export function addSubflowPort(flow: FlowState, kind: 'input' | 'output', name: string, type: string): SubflowPort {
  const input = kind === 'input'
  const list = input ? flow.subflowInputs : flow.subflowOutputs
  const nodeId = nanoid()
  const portId = nanoid()
  const node: Node = {
    id: nodeId,
    type: 'custom',
    position: { x: input ? 50 : 400, y: 50 + list.length * 100 },
    data: {
      nodeType: input ? 'subflow-input' : 'subflow-output',
      label: name,
      portName: name,
      portType: type,
      portId: portId,
    },
  }
  flow.nodes.push(node)
  const port: SubflowPort = {
    id: portId,
    name,
    type,
    nodeId,
  }
  list.push(port)
  flow.updatedAt = new Date()
  flow.dirty = true
  return port
}

/** Remove a subflow port and its port node (with the node's wires). */
export function removeSubflowPort(flow: FlowState, portId: string, isInput: boolean): void {
  if (!flow.isSubflow) return

  const ports = isInput ? flow.subflowInputs : flow.subflowOutputs
  const portIndex = ports.findIndex((p) => p.id === portId)
  if (portIndex === -1) return

  const port = ports[portIndex]

  // Remove the associated node and its edges
  flow.nodes = flow.nodes.filter((n) => n.id !== port.nodeId)
  flow.edges = flow.edges.filter(
    (e) => e.source !== port.nodeId && e.target !== port.nodeId
  )

  // Remove the port
  ports.splice(portIndex, 1)
  flow.updatedAt = new Date()
  flow.dirty = true
}

/** Rename or retype a subflow port, and its port node with it. */
export function updateSubflowPort(flow: FlowState, portId: string, updates: { name?: string; type?: string }): void {
  if (!flow.isSubflow) return

  // Find the port in inputs or outputs
  let port = flow.subflowInputs.find((p) => p.id === portId)
  if (!port) {
    port = flow.subflowOutputs.find((p) => p.id === portId)
  }
  if (!port) return

  // Update port
  if (updates.name !== undefined) port.name = updates.name
  if (updates.type !== undefined) port.type = updates.type

  // Update the associated node's data
  const node = flow.nodes.find((n) => n.id === port!.nodeId)
  if (node) {
    if (updates.name !== undefined) {
      node.data = { ...node.data, label: updates.name, portName: updates.name }
    }
    if (updates.type !== undefined) {
      node.data = { ...node.data, portType: updates.type }
    }
  }

  flow.updatedAt = new Date()
  flow.dirty = true
}

/**
 * Give every subflow instance the ports of the subflow it runs (`_dynamicInputs` /
 * `_dynamicOutputs`, typed, as BaseNode, wiring and the engine read them), and drop wires to
 * ports the subflow no longer has. An instance whose subflow is missing is left as it is (its
 * wires too), so a subflow that comes back later finds them. Returns what changed.
 */
export function syncSubflowInstances(
  flows: readonly FlowState[],
  getDefinition: (nodeType: string) => NodeDefinition | undefined = () => undefined,
): { updated: number; pruned: number } {
  let updated = 0
  let pruned = 0
  for (const flow of flows) if (flow.isSubflow) syncSubflowPorts(flow)
  const toPorts = (list: SubflowPort[]) => list.map((p) => ({ id: p.id, type: p.type || 'any', label: p.name }))
  for (const flow of flows) {
    for (const node of flow.nodes) {
      if (!hostsSubflow(node.data?.nodeType)) continue
      const sub = typeof node.data.subflowId === 'string' ? flows.find((f) => f.id === node.data.subflowId && f.isSubflow) : undefined
      if (!sub) continue
      const ins = toPorts(sub.subflowInputs)
      // A Replicator's outputs are lists (one item a copy): typed any, so they reach list inputs.
      const outs = node.data.nodeType === 'replicator'
        ? sub.subflowOutputs.map((p) => ({ id: p.id, type: 'any', label: `${p.name} (list)` }))
        : toPorts(sub.subflowOutputs)
      const params = subflowParamControls(sub)
      if (
        JSON.stringify(node.data._dynamicInputs ?? []) !== JSON.stringify(ins) ||
        JSON.stringify(node.data._dynamicOutputs ?? []) !== JSON.stringify(outs) ||
        JSON.stringify(node.data._dynamicControls ?? []) !== JSON.stringify(params)
      ) {
        node.data = { ...node.data, _dynamicInputs: ins, _dynamicOutputs: outs, _dynamicControls: params }
        updated++
      }
      const inIds = new Set(ins.map((p) => p.id))
      const outIds = new Set(outs.map((p) => p.id))
      const kept = flow.edges.filter((e) =>
        !(e.target === node.id && !inIds.has(e.targetHandle ?? '')) && !(e.source === node.id && !outIds.has(e.sourceHandle ?? '')))
      if (kept.length !== flow.edges.length) {
        pruned += flow.edges.length - kept.length
        const gone: Edge[] = JSON.parse(JSON.stringify(flow.edges.filter((e) => !kept.includes(e))))
        const goneIds = new Set(gone.map((e) => e.id))
        const entries = gone.map((edge) => ({
          edge,
          waiting: true,
          alongside: kept.filter((x) => x.target === edge.target && x.targetHandle === edge.targetHandle).map((x) => x.id),
        }))
        prunedSubflowWires.set(flow.id, [...(prunedSubflowWires.get(flow.id) ?? []).filter((w) => !goneIds.has(w.edge.id)), ...entries])
        flow.edges = kept
        flow.dirty = true
        flow.updatedAt = new Date()
      }
    }
  }
  // A port that came back brings back the wires removed with it, once both ends of the wire and
  // both its ports are there. A wire is only brought back at the sync that sees its port return
  // (`waiting`): one that is out while its port is there was deleted on purpose and is forgotten.
  // A wire whose node is gone keeps waiting (undoing that delete brings the node back).
  for (const flow of flows) {
    const stash = prunedSubflowWires.get(flow.id)
    if (!stash?.length) continue
    const byId = new Map(flow.nodes.map((n) => [n.id, n]))
    const hasPort = (id: string, handle: string | null | undefined, list: '_dynamicInputs' | '_dynamicOutputs') => {
      const n = byId.get(id)
      if (!n) return false
      if (!hostsSubflow(n.data?.nodeType)) return true
      const ports = n.data?.[list]
      return Array.isArray(ports) && ports.some((p: { id?: unknown }) => p?.id === (handle ?? ''))
    }
    const takesMany = (id: string, handle: string | null | undefined) => {
      const type = byId.get(id)?.data?.nodeType
      if (hostsSubflow(type)) return false
      return !!getDefinition(type)?.inputs.find((p) => p.id === handle)?.multiple
    }
    const same = (x: Edge, e: Edge) =>
      x.id === e.id || (x.source === e.source && x.sourceHandle === e.sourceHandle && x.target === e.target && x.targetHandle === e.targetHandle)
    const kept: PrunedWire[] = []
    const back: Edge[] = []
    for (const w of stash) {
      const e = w.edge
      if (flow.edges.some((x) => same(x, e)) || back.some((x) => same(x, e))) {
        kept.push({ ...w, waiting: false }) // in place: may wait again if its port goes again
        continue
      }
      if (!byId.has(e.source) || !byId.has(e.target)) {
        kept.push(w)
        continue
      }
      if (!hasPort(e.source, e.sourceHandle, '_dynamicOutputs') || !hasPort(e.target, e.targetHandle, '_dynamicInputs')) {
        kept.push({ ...w, waiting: true })
        continue
      }
      if (!w.waiting) continue // deleted while its port was there: forgotten
      const taken = flow.edges.some((x) => x.target === e.target && x.targetHandle === e.targetHandle && !w.alongside.includes(x.id))
      if (taken && !takesMany(e.target, e.targetHandle)) continue
      back.push(e)
      kept.push({ ...w, waiting: false })
    }
    if (kept.length) prunedSubflowWires.set(flow.id, kept)
    else prunedSubflowWires.delete(flow.id)
    if (!back.length) continue
    flow.edges = [...flow.edges, ...back]
    flow.dirty = true
    flow.updatedAt = new Date()
  }
  return { updated, pruned }
}

/**
 * Move nodes of `sourceFlow` into a new subflow (made by `makeSubflow`, once the selection is known
 * to hold nodes) and put an instance of it in their place, wired as they were through typed ports.
 * The caller brings instances in step afterwards.
 */
export function groupIntoSubflow(
  sourceFlow: FlowState,
  nodeIds: string[],
  name: string,
  makeSubflow: () => FlowState,
  getDef: (type: string) => NodeDefinition | undefined,
): { subflow: FlowState; instanceNodeId: string } | null {
  if (nodeIds.length === 0) return null

  // Get selected nodes
  const selectedNodes = sourceFlow.nodes.filter((n) => nodeIds.includes(n.id))
  if (selectedNodes.length === 0) return null

  // Get edges between selected nodes
  const nodeIdSet = new Set(nodeIds)
  const internalEdges = sourceFlow.edges.filter(
    (e) => nodeIdSet.has(e.source) && nodeIdSet.has(e.target)
  )

  // Find edges that cross the selection boundary (inputs/outputs)
  const incomingEdges = sourceFlow.edges.filter(
    (e) => !nodeIdSet.has(e.source) && nodeIdSet.has(e.target)
  )
  const outgoingEdges = sourceFlow.edges.filter(
    (e) => nodeIdSet.has(e.source) && !nodeIdSet.has(e.target)
  )

  // Calculate bounding box for positioning
  const minX = Math.min(...selectedNodes.map((n) => n.position.x))
  const minY = Math.min(...selectedNodes.map((n) => n.position.y))

  // Create the subflow (dirty: only changed flows are saved, and nothing else may touch it)
  const subflow = makeSubflow()
  subflow.dirty = true

  // Copy nodes with adjusted positions
  const nodeIdMap = new Map<string, string>() // old ID -> new ID
  for (const node of selectedNodes) {
    const newId = nanoid()
    nodeIdMap.set(node.id, newId)

    const newNode: Node = {
      ...JSON.parse(JSON.stringify(node)),
      id: newId,
      position: {
        x: node.position.x - minX + 150, // Offset to leave room for input nodes
        y: node.position.y - minY + 50,
      },
    }
    subflow.nodes.push(newNode)
  }

  // Copy internal edges with updated IDs
  for (const edge of internalEdges) {
    const newSource = nodeIdMap.get(edge.source)
    const newTarget = nodeIdMap.get(edge.target)
    if (!newSource || !newTarget) continue // Skip edges with missing nodes

    const newEdge: Edge = {
      id: nanoid(),
      source: newSource,
      sourceHandle: edge.sourceHandle,
      target: newTarget,
      targetHandle: edge.targetHandle,
    }
    subflow.edges.push(newEdge)
  }

  // Ports take the type and name of the inside port they connect to (not 'any'), so the
  // instance's ports are type-checked like any node's.
  const portOf = (nodeId: string, handle: string | null | undefined, dir: 'inputs' | 'outputs') => {
    const n = selectedNodes.find((x) => x.id === nodeId)
    const type = n?.data?.nodeType as string | undefined
    const dyn = (n?.data?.[dir === 'inputs' ? '_dynamicInputs' : '_dynamicOutputs'] as Array<{ id: string; type: string; label?: string; multiple?: boolean }> | undefined) ?? []
    return (type ? getDef(type)?.[dir].find((p) => p.id === handle) : undefined) ?? dyn.find((p) => p.id === handle)
  }
  // One input port per inside port; but every wire into a `multiple` input (a 3D scene's
  // objects) gets its own, or all but one would be lost.
  const inKey = (edge: Edge) => (portOf(edge.target, edge.targetHandle, 'inputs')?.multiple ? edge.id : `${edge.target}:${edge.targetHandle}`)

  // Create subflow inputs for incoming connections
  const inputPortMap = new Map<string, SubflowPort>() // inKey -> port
  for (const edge of incomingEdges) {
    const key = inKey(edge)
    if (!inputPortMap.has(key)) {
      const inside = portOf(edge.target, edge.targetHandle, 'inputs')
      const port = addSubflowPort(subflow, 'input', inside?.label ?? edge.targetHandle ?? 'input', inside?.type ?? 'any')
      if (port) {
        inputPortMap.set(key, port)

        // Connect the input node to the internal node
        const targetId = nodeIdMap.get(edge.target)
        if (targetId) {
          subflow.edges.push({
            id: nanoid(),
            source: port.nodeId,
            sourceHandle: 'value',
            target: targetId,
            targetHandle: edge.targetHandle,
          })
        }
      }
    }
  }

  // Create subflow outputs for outgoing connections
  const outputPortMap = new Map<string, SubflowPort>() // "sourceNodeId:sourceHandle" -> port
  for (const edge of outgoingEdges) {
    const key = `${edge.source}:${edge.sourceHandle}`
    if (!outputPortMap.has(key)) {
      const inside = portOf(edge.source, edge.sourceHandle, 'outputs')
      const port = addSubflowPort(subflow, 'output', inside?.label ?? edge.sourceHandle ?? 'output', inside?.type ?? 'any')
      if (port) {
        outputPortMap.set(key, port)

        // Connect the internal node to the output node
        const sourceId = nodeIdMap.get(edge.source)
        if (sourceId) {
          subflow.edges.push({
            id: nanoid(),
            source: sourceId,
            sourceHandle: edge.sourceHandle,
            target: port.nodeId,
            targetHandle: 'value',
          })
        }
      }
    }
  }

  // Lay the port nodes out around the copied nodes, inputs to the left and outputs to the right
  // (they were put at fixed spots, on top of the nodes they connect to).
  const copied = new Set(nodeIdMap.values())
  const content = subflow.nodes.filter((n) => copied.has(n.id))
  if (content.length) {
    const left = Math.min(...content.map((n) => n.position.x))
    const right = Math.max(...content.map((n) => n.position.x))
    const top = Math.min(...content.map((n) => n.position.y))
    subflow.subflowInputs.forEach((port, i) => {
      const n = subflow.nodes.find((x) => x.id === port.nodeId)
      if (n) n.position = { x: left - SUBFLOW_PORT_GAP, y: top + i * 140 }
    })
    subflow.subflowOutputs.forEach((port, i) => {
      const n = subflow.nodes.find((x) => x.id === port.nodeId)
      if (n) n.position = { x: right + SUBFLOW_PORT_GAP, y: top + i * 140 }
    })
  }

  // Calculate center position of selected nodes for subflow instance placement
  const centerX = selectedNodes.reduce((sum, n) => sum + n.position.x, 0) / selectedNodes.length
  const centerY = selectedNodes.reduce((sum, n) => sum + n.position.y, 0) / selectedNodes.length

  // Remove selected nodes and their edges from source flow
  sourceFlow.nodes = sourceFlow.nodes.filter((n) => !nodeIdSet.has(n.id))
  sourceFlow.edges = sourceFlow.edges.filter(
    (e) => !nodeIdSet.has(e.source) && !nodeIdSet.has(e.target)
  )

  // Add subflow instance node to source flow
  const instanceNodeId = nanoid()
  const instanceNode: Node = {
    id: instanceNodeId,
    type: 'custom',
    position: { x: centerX, y: centerY },
    data: {
      nodeType: 'subflow',
      label: name,
      subflowId: subflow.id,
    },
  }
  sourceFlow.nodes.push(instanceNode)

  // Reconnect incoming edges to the subflow instance
  for (const edge of incomingEdges) {
    const port = inputPortMap.get(inKey(edge))
    if (port) {
      sourceFlow.edges.push({
        id: nanoid(),
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: instanceNodeId,
        targetHandle: port.id, // Use port ID as handle
      })
    }
  }

  // Reconnect outgoing edges from the subflow instance
  for (const edge of outgoingEdges) {
    const key = `${edge.source}:${edge.sourceHandle}`
    const port = outputPortMap.get(key)
    if (port) {
      sourceFlow.edges.push({
        id: nanoid(),
        source: instanceNodeId,
        sourceHandle: port.id, // Use port ID as handle
        target: edge.target,
        targetHandle: edge.targetHandle,
      })
    }
  }

  sourceFlow.updatedAt = new Date()
  sourceFlow.dirty = true

  return { subflow, instanceNodeId }
}

/**
 * Put a subflow instance's inner nodes back into `flow` in its place, wired as they were (an
 * unwired parameter becomes a Constant or Textbox made by `addNode`). Returns the new node ids.
 */
export function unpackInstance(
  flow: FlowState,
  flows: readonly FlowState[],
  instanceNodeId: string,
  addNode: (nodeType: string, position: XYPosition, data: Record<string, unknown>) => Node | null,
): string[] | null {
  const instanceNode = flow.nodes.find((n) => n.id === instanceNodeId)
  if (!instanceNode || instanceNode.data?.nodeType !== 'subflow') return null

  const subflowId = instanceNode.data.subflowId as string
  const subflow = flows.find((f) => f.id === subflowId)
  if (!subflow) return null

  // Get edges connected to the instance
  const incomingEdges = flow.edges.filter((e) => e.target === instanceNodeId)
  const outgoingEdges = flow.edges.filter((e) => e.source === instanceNodeId)

  // Copy subflow nodes (excluding subflow-input and subflow-output nodes)
  const nodeIdMap = new Map<string, string>()
  const newNodeIds: string[] = []

  for (const node of subflow.nodes) {
    if (node.data?.nodeType === 'subflow-input' || node.data?.nodeType === 'subflow-output') {
      continue
    }

    const newId = nanoid()
    nodeIdMap.set(node.id, newId)
    newNodeIds.push(newId)

    const newNode: Node = {
      ...JSON.parse(JSON.stringify(node)),
      id: newId,
      position: {
        x: instanceNode.position.x + node.position.x - 150,
        y: instanceNode.position.y + node.position.y - 50,
      },
    }
    flow.nodes.push(newNode)
  }

  // Copy internal edges (excluding those connected to input/output nodes)
  for (const edge of subflow.edges) {
    const sourceNode = subflow.nodes.find((n) => n.id === edge.source)
    const targetNode = subflow.nodes.find((n) => n.id === edge.target)

    if (
      sourceNode?.data?.nodeType === 'subflow-input' ||
      targetNode?.data?.nodeType === 'subflow-output'
    ) {
      continue
    }

    const newSource = nodeIdMap.get(edge.source)
    const newTarget = nodeIdMap.get(edge.target)
    if (newSource && newTarget) {
      flow.edges.push({
        id: nanoid(),
        source: newSource,
        sourceHandle: edge.sourceHandle,
        target: newTarget,
        targetHandle: edge.targetHandle,
      })
    }
  }

  // Reconnect incoming edges
  for (const edge of incomingEdges) {
    // Find which input port this was connected to
    const inputPort = subflow.subflowInputs.find((p) => p.id === edge.targetHandle)
    if (inputPort) {
      // Everything the input node fed inside the subflow (a port can feed several nodes)
      for (const internalEdge of subflow.edges.filter((e) => e.source === inputPort.nodeId)) {
        const newTarget = nodeIdMap.get(internalEdge.target)
        if (!newTarget) continue
        flow.edges.push({
          id: nanoid(),
          source: edge.source,
          sourceHandle: edge.sourceHandle,
          target: newTarget,
          targetHandle: internalEdge.targetHandle,
        })
      }
    }
  }

  // An unwired input gave the inner nodes the instance's own value, else the subflow's Default:
  // unpacked, a Constant (or Textbox for text) gives it to them, so the flow computes the same.
  for (const port of subflow.subflowInputs) {
    if (incomingEdges.some((e) => e.targetHandle === port.id)) continue
    const portNode = subflow.nodes.find((n) => n.id === port.nodeId)
    const own = PARAM_PORT_TYPES.has(port.type) ? instanceNode.data?.[port.id] : undefined
    const value = own !== undefined && own !== null && own !== '' ? own : subflowDefault(portNode?.data?.defaultValue, port.type)
    if (value === undefined) continue
    const targets = subflow.edges
      .filter((e) => e.source === port.nodeId)
      .map((e) => [nodeIdMap.get(e.target), e.targetHandle] as const)
      .filter((t): t is readonly [string, string | null | undefined] => !!t[0])
    if (!targets.length) continue
    const text = typeof value === 'string'
    if (!text && typeof value !== 'number' && typeof value !== 'boolean') continue
    const position = { x: instanceNode.position.x - 260, y: instanceNode.position.y + 80 * subflow.subflowInputs.indexOf(port) }
    const source = text
      ? addNode('textbox', position, { label: port.name, text: value })
      : addNode('constant', position, { label: port.name, value: typeof value === 'boolean' ? (value ? 1 : 0) : value })
    if (!source) continue
    newNodeIds.push(source.id)
    for (const [target, handle] of targets) {
      flow.edges.push({ id: nanoid(), source: source.id, sourceHandle: text ? 'text' : 'value', target, targetHandle: handle ?? undefined })
    }
  }

  // Reconnect outgoing edges
  for (const edge of outgoingEdges) {
    // Find which output port this was connected from
    const outputPort = subflow.subflowOutputs.find((p) => p.id === edge.sourceHandle)
    if (outputPort) {
      // Find what was connected to the output node inside the subflow
      const internalEdge = subflow.edges.find(
        (e) => e.target === outputPort.nodeId
      )
      const newSource = internalEdge ? nodeIdMap.get(internalEdge.source) : undefined
      if (internalEdge && newSource) {
        flow.edges.push({
          id: nanoid(),
          source: newSource,
          sourceHandle: internalEdge.sourceHandle,
          target: edge.target,
          targetHandle: edge.targetHandle,
        })
      }
    }
  }

  // Remove the instance node and its edges
  flow.nodes = flow.nodes.filter((n) => n.id !== instanceNodeId)
  flow.edges = flow.edges.filter(
    (e) => e.source !== instanceNodeId && e.target !== instanceNodeId
  )

  flow.updatedAt = new Date()
  flow.dirty = true

  return newNodeIds
}
