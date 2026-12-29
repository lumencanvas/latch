/**
 * What a person does on the canvas, carried to the stores: selecting and inspecting, moving, wiring,
 * deleting with Vue Flow's own key, and stepping into a subflow.
 */
import { watch } from 'vue'
import type { Connection, NodeChange, useVueFlow } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useGraphEdits } from '@/composables/useGraphEdits'
import { hostsSubflow } from '@/engine/expandGraph'
import { isWireInFlow, validateConnection } from '@/utils/connections'

type CanvasApi = Pick<ReturnType<typeof useVueFlow>,
  'onConnect' | 'addEdges' | 'onNodeDragStart' | 'onNodeDragStop' | 'onPaneClick' | 'onNodeClick' | 'onNodeDoubleClick' | 'getSelectedNodes' | 'setCenter' | 'viewport'>

/** `say` shows why a wire can't go where it was dropped; `shown`: the canvas is on screen. */
export function useCanvasEvents(canvas: CanvasApi, say: (message: string) => void, shown: () => boolean) {
  const flows = useFlowsStore()
  const nodeTypes = useNodesStore()
  const ui = useUIStore()
  const graphEdits = useGraphEdits()
  const { startBatch, endBatch } = useFlowHistory()

  /** For new wires: one already in the flow stays (see isWireInFlow). */
  function isValidConnection(connection: Connection): boolean {
    if (isWireInFlow(connection, flows.activeFlow?.edges ?? [])) return true
    const { valid, reason } = validateConnection(
      connection,
      (type) => nodeTypes.getDefinition(type),
      (id) => flows.activeFlow?.nodes.find((n) => n.id === id)?.data as Record<string, unknown> | undefined,
    )
    if (!valid && reason) say(reason)
    return valid
  }

  canvas.onConnect((connection) => {
    canvas.addEdges([connection])
    if (flows.activeFlow) graphEdits.connect(connection)
  })

  let beforeDrag: ReturnType<typeof startBatch> = null
  canvas.onNodeDragStart(() => { beforeDrag = startBatch() })
  canvas.onNodeDragStop(({ node }) => {
    flows.updateNodePosition(node.id, node.position)
    // Moving runs every frame of a drag, so it doesn't mark the flow changed: this does.
    flows.markDirty()
    if (beforeDrag) endBatch(beforeDrag, 'Move node')
    beforeDrag = null
  })

  // What's selected is kept twice: on each node, which is what the canvas draws, and in the ui store,
  // which is what the rest of the app reads and sets. Each follows the other.
  watch(() => [...ui.selectedNodes], (ids) => {
    for (const node of flows.activeNodes as { id: string; selected?: boolean }[]) {
      if (!!node.selected !== ids.includes(node.id)) node.selected = !node.selected
    }
  }, { flush: 'sync' })
  watch(() => canvas.getSelectedNodes.value.map((n) => n.id), (ids) => {
    ui.selectNodes(ids)
    if (ids.length === 1) ui.setInspectedNode(ids[0])
    else if (ids.length === 0) ui.setInspectedNode(null)
  })

  canvas.onPaneClick(() => {
    ui.clearSelection()
    ui.setInspectedNode(null)
  })

  canvas.onNodeClick(({ node, event }) => {
    if (!event.shiftKey) ui.setInspectedNode(node.id)
  })

  // A Subflow node opens its subflow (its label has a double-click of its own).
  canvas.onNodeDoubleClick(({ node }) => {
    const id = hostsSubflow(node.data?.nodeType) ? node.data.subflowId : undefined
    if (typeof id === 'string' && flows.enterSubflow(id)) ui.clearSelection()
  })

  function onNodesChange(changes: NodeChange[]): void {
    const removed = changes.filter((c) => c.type === 'remove')
    if (!removed.length) return
    const before = startBatch()
    for (const { id } of removed) {
      flows.removeNode(id)
      ui.removeFromSelection(id)
      if (ui.inspectedNode === id) ui.setInspectedNode(null)
    }
    endBatch(before, `Delete ${removed.length} node${removed.length > 1 ? 's' : ''}`)
  }

  // Asked for from elsewhere (the loading indicator, the model prompt): select a node and go to it.
  watch(() => (shown() ? ui.focusingNodeId : null), (id) => {
    if (!id) return
    ui.focusingNodeId = null
    const node = flows.activeFlow?.nodes.find((n) => n.id === id)
    if (!node) return
    ui.selectNodes([node.id])
    void canvas.setCenter(node.position.x + 100, node.position.y + 60, { zoom: Math.max(0.8, canvas.viewport.value.zoom), duration: 300 })
  })

  return { isValidConnection, onNodesChange }
}
