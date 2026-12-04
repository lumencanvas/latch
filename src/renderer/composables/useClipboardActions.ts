/**
 * The editor's selection actions: delete, copy, cut, paste, duplicate, and the window `paste`
 * event (flow JSON on the clipboard opens as a new flow, anything else pastes copied nodes). Each
 * edit is one undo step. Out of EditorView (refactor 3.4); Vue Flow pieces are passed in.
 */
import { ref } from 'vue'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useGraphEdits } from '@/composables/useGraphEdits'
import { useFlowLibrary, looksLikeFlowText } from '@/composables/useFlowLibrary'

/** Copied nodes, positioned relative to the selection's top-left corner, and the wires among them. */
export interface ClipboardData {
  nodes: Array<{ id: string; nodeType: string; position: { x: number; y: number }; data: Record<string, unknown> }>
  edges: Array<{ source: string; sourceHandle?: string | null; target: string; targetHandle?: string | null }>
  copyOffset: { x: number; y: number }
}

export interface ClipboardDeps {
  /** The wires selected on the canvas. */
  selectedEdgeIds: () => string[]
  getViewport: () => { x: number; y: number; zoom: number }
}

export function useClipboardActions(deps: ClipboardDeps) {
  const flowsStore = useFlowsStore()
  const uiStore = useUIStore()
  const nodesStore = useNodesStore()
  const graphEdits = useGraphEdits()
  const flowLibrary = useFlowLibrary()
  const { startBatch, endBatch } = useFlowHistory()

  const clipboard = ref<ClipboardData | null>(null)

  /** Mark exactly these nodes selected on the canvas, and in the ui store. */
  function selectOnCanvas(ids: string[]) {
    uiStore.selectNodes(ids)
    flowsStore.activeNodes.forEach(n => {
      (n as { selected?: boolean }).selected = ids.includes(n.id)
    })
  }

  /** Serialized nodes with a fresh label/definition attached, like every other add-node path. */
  function withDefinitions(list: ClipboardData['nodes']) {
    return list
      .map(n => {
        const definition = nodesStore.getDefinition(n.nodeType)
        if (!definition) return null
        return {
          id: n.id,
          nodeType: n.nodeType,
          position: n.position,
          data: {
            ...n.data,
            label: definition.name,
            nodeType: n.nodeType,
            definition,
          },
        }
      })
      .filter((n): n is NonNullable<typeof n> => n !== null)
  }

  /**
   * Delete selected nodes and edges
   */
  function deleteSelected() {
    const selectedNodeIds = uiStore.selectedNodes
    const selectedEdgeIds = deps.selectedEdgeIds()

    // Nothing selected
    if (selectedNodeIds.length === 0 && selectedEdgeIds.length === 0) return

    // One undo step for the nodes (with their wires) and the wires.
    graphEdits.deleteSelection(selectedNodeIds, selectedEdgeIds)

    if (selectedNodeIds.length > 0) {
      // Exposed controls + tile positions are NOT pruned here, so Undo brings a deleted node's
      // panel tile back where it was. The Control Panel skips tiles whose node is gone and
      // prunes them (across all flows) when it mounts.

      // Clear selection
      uiStore.clearSelection()

      // Clear inspected node if it was deleted
      if (uiStore.inspectedNode && selectedNodeIds.includes(uiStore.inspectedNode)) {
        uiStore.setInspectedNode(null)
      }
    }
  }

  /**
   * Copy selected nodes to clipboard
   */
  function copySelectedNodes() {
    // serializeSelection captures the selected nodes AND the wires between them
    // (boundary-crossing edges excluded). Tested in the flows store.
    const { nodes, edges } = flowsStore.serializeSelection(uiStore.selectedNodes)
    if (nodes.length === 0) return

    // Normalize positions to the selection's bounding box so paste can re-anchor.
    const minX = Math.min(...nodes.map(n => n.position.x))
    const minY = Math.min(...nodes.map(n => n.position.y))

    clipboard.value = {
      nodes: nodes.map(n => ({
        ...n,
        position: { x: n.position.x - minX, y: n.position.y - minY },
      })),
      edges,
      copyOffset: { x: 20, y: 20 }, // Offset for pasted nodes
    }
  }

  /**
   * Cut selected nodes (copy + delete)
   */
  function cutSelectedNodes() {
    copySelectedNodes()

    if (clipboard.value && clipboard.value.nodes.length > 0) {
      const before = startBatch()

      const nodeIds = uiStore.selectedNodes.slice()
      flowsStore.removeNodes(nodeIds)
      uiStore.clearSelection()

      endBatch(before, `Cut ${nodeIds.length} node${nodeIds.length > 1 ? 's' : ''}`)
    }
  }

  /**
   * Paste nodes from clipboard
   */
  function pasteNodes() {
    if (!clipboard.value || clipboard.value.nodes.length === 0) return

    const before = startBatch()

    // Get paste position (center of viewport or offset from original)
    const viewport = deps.getViewport()
    const baseX = -viewport.x / viewport.zoom + 100
    const baseY = -viewport.y / viewport.zoom + 100

    // Unknown node types are skipped; insertSubgraph drops any edge whose endpoint was skipped.
    const nodes = withDefinitions(clipboard.value.nodes)

    const { nodeIds: newNodeIds } = flowsStore.insertSubgraph(nodes, clipboard.value.edges, {
      x: baseX + clipboard.value.copyOffset.x,
      y: baseY + clipboard.value.copyOffset.y,
    })

    // Increase offset for next paste
    clipboard.value.copyOffset.x += 20
    clipboard.value.copyOffset.y += 20

    // Select pasted nodes
    selectOnCanvas(newNodeIds)

    endBatch(before, `Paste ${newNodeIds.length} node${newNodeIds.length > 1 ? 's' : ''}`)
  }

  /**
   * Duplicate selected nodes in place
   */
  function duplicateSelectedNodes() {
    // Capture the selection + the wires between its nodes (tested in the store),
    // then re-attach a fresh label/definition before cloning.
    const { nodes: selNodes, edges } = flowsStore.serializeSelection(uiStore.selectedNodes)
    if (selNodes.length === 0) return

    const before = startBatch()

    const nodes = withDefinitions(selNodes)

    const { nodeIds: newNodeIds } = flowsStore.insertSubgraph(nodes, edges, { x: 20, y: 20 })

    // Select duplicated nodes
    selectOnCanvas(newNodeIds)

    endBatch(before, `Duplicate ${newNodeIds.length} node${newNodeIds.length > 1 ? 's' : ''}`)
  }

  /** Paste: LATCH flow JSON on the clipboard opens as a new flow; anything else pastes copied nodes. */
  async function onPaste(e: ClipboardEvent) {
    const t = e.target as HTMLElement | null
    if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable)) return
    if (t?.closest('.modal-overlay, .monaco-editor')) return
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (text && looksLikeFlowText(text)) {
      e.preventDefault()
      await flowLibrary.importText(text)
      return
    }
    e.preventDefault()
    pasteNodes()
  }

  return { clipboard, deleteSelected, copySelectedNodes, cutSelectedNodes, pasteNodes, duplicateSelectedNodes, onPaste, selectOnCanvas }
}
