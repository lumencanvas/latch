/**
 * Adding nodes onto the canvas: an HTML5 drop, a pointer drag from the sidebar (queued in the ui
 * store) and tap-to-add from the palette (placed near the centre, cascading). One undo step each.
 * Out of EditorView (refactor 3.4).
 */
import { watch } from 'vue'
import type { XYPosition } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { useFlowHistory } from '@/composables/useFlowHistory'

export interface NodeDropDeps {
  /** Pane-relative screen point → flow coordinates (Vue Flow's `project`). */
  project: (point: XYPosition) => XYPosition
}

export function useNodeDrop(deps: NodeDropDeps) {
  const flowsStore = useFlowsStore()
  const uiStore = useUIStore()
  const nodesStore = useNodesStore()
  const { startBatch, endBatch } = useFlowHistory()
  const project = deps.project

  // Handle drop from sidebar
  function onDragOver(event: DragEvent) {
    event.preventDefault()
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy'
    }
  }

  function onDrop(event: DragEvent) {
    const nodeType = event.dataTransfer?.getData('application/clasp-node')
    if (!nodeType) return
    event.preventDefault()
    addNodeAtClientPoint(nodeType, event.clientX, event.clientY)
  }

  // Add a node at a client (viewport) point over the canvas: sidebar drags (pointer-driven, see
  // AppSidebar) and any HTML5 drop land here.
  function addNodeAtClientPoint(nodeType: string, clientX: number, clientY: number, extra: Record<string, unknown> = {}) {
    const definition = nodesStore.getDefinition(nodeType)
    if (!definition) return
    const canvas = document.querySelector('.flow-canvas')
    if (!canvas) return
    const { left, top } = canvas.getBoundingClientRect()
    const position = project({ x: clientX - left, y: clientY - top })
    const before = startBatch()
    flowsStore.addNode(nodeType, position, {
      label: definition.name,
      nodeType: nodeType,
      definition: definition,
      ...extra,
    })
    endBatch(before, `Add ${definition.name} node`)
  }

  // Tap-to-add: place a node requested from the palette near the canvas center
  // (the palette is outside the Vue Flow tree, so it can't project coordinates).
  // Successive adds cascade diagonally so they don't stack on the exact center.
  let tapAddCascade = 0
  function addNodeAtCenter(nodeType: string, extra: Record<string, unknown> = {}) {
    const definition = nodesStore.getDefinition(nodeType)
    if (!definition) return
    const pane = document.querySelector('.vue-flow__pane') as HTMLElement | null
    const rect = pane?.getBoundingClientRect()
    const step = (tapAddCascade % 6) * 36
    tapAddCascade++
    const center = rect
      ? { x: rect.width / 2 + step, y: rect.height / 2 + step }
      : { x: 200 + step, y: 200 + step }
    const position = project(center)
    const before = startBatch()
    flowsStore.addNode(nodeType, position, {
      label: definition.name,
      nodeType,
      definition,
      ...extra,
    })
    endBatch(before, `Add ${definition.name} node`)
  }

  watch(
    () => uiStore.nodeAddNonce,
    () => {
      const drops = [...uiStore.pendingNodeDrops]
      uiStore.pendingNodeDrops = []
      for (const d of drops) addNodeAtClientPoint(d.nodeType, d.clientX, d.clientY, d.data)
      if (uiStore.pendingNodeAdds.length === 0) return
      const types = [...uiStore.pendingNodeAdds]
      uiStore.pendingNodeAdds = []
      for (const t of types) {
        if (typeof t === 'string') addNodeAtCenter(t)
        else addNodeAtCenter(t.nodeType, t.data)
      }
    }
  )

  return { onDragOver, onDrop, addNodeAtClientPoint, addNodeAtCenter }
}
