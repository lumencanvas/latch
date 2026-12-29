/**
 * Adding nodes onto the canvas: an HTML5 drop, a pointer drag from the sidebar, and what the
 * palette and the dialogs ask for (the last two queued in the ui store). One undo step each.
 */
import { watch } from 'vue'
import type { XYPosition } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore, type NodeGroup } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { useFlowHistory } from '@/composables/useFlowHistory'

export interface NodeDropDeps {
  /** Pane-relative screen point → flow coordinates (Vue Flow's `project`). */
  project: (point: XYPosition) => XYPosition
  /** The canvas is on screen: what's queued waits for it. */
  shown: () => boolean
}

export function useNodeDrop({ project, shown }: NodeDropDeps) {
  const flowsStore = useFlowsStore()
  const uiStore = useUIStore()
  const nodesStore = useNodesStore()
  const { withHistory } = useFlowHistory()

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

  // Add a node at a client (viewport) point over the canvas: drags out of the palette
  // (usePaletteDrag) and any HTML5 drop land here.
  function addNodeAtClientPoint(nodeType: string, clientX: number, clientY: number, extra: Record<string, unknown> = {}) {
    const definition = nodesStore.getDefinition(nodeType)
    if (!definition) return
    const canvas = document.querySelector('.flow-canvas')
    if (!canvas) return
    const { left, top } = canvas.getBoundingClientRect()
    const position = project({ x: clientX - left, y: clientY - top })
    withHistory(`Add ${definition.name} node`, () => flowsStore.addNode(nodeType, position, {
      label: definition.name,
      nodeType,
      definition,
      ...extra,
    }))
  }

  /** The middle of what the canvas shows. Successive adds step aside, so they don't cover each other. */
  let added = 0
  function nextPlace(): XYPosition {
    const rect = document.querySelector('.vue-flow__pane')?.getBoundingClientRect()
    const step = (added++ % 6) * 36
    return project(rect ? { x: rect.width / 2 + step, y: rect.height / 2 + step } : { x: 200 + step, y: 200 + step })
  }

  function addNodeAtCenter(nodeType: string, extra: Record<string, unknown> = {}) {
    const definition = nodesStore.getDefinition(nodeType)
    if (!definition) return
    withHistory(`Add ${definition.name} node`, () => flowsStore.addNode(nodeType, nextPlace(), {
      label: definition.name,
      nodeType,
      definition,
      ...extra,
    }))
  }

  function addGroupAtCenter({ name, nodes, edges }: NodeGroup) {
    const { x, y } = nextPlace()
    const middle = { x: x - Math.max(...nodes.map((n) => n.position.x)) / 2, y: y - Math.max(...nodes.map((n) => n.position.y)) / 2 }
    const { nodeIds } = withHistory(`Add ${name}`, () => flowsStore.insertSubgraph(nodes, edges, middle))
    uiStore.selectNodes(nodeIds)
  }

  /** Add what was asked for from outside the canvas (the ui store's queues), and empty them. */
  function addQueued() {
    const drops = uiStore.pendingNodeDrops
    const adds = uiStore.pendingNodeAdds
    uiStore.pendingNodeDrops = []
    uiStore.pendingNodeAdds = []
    for (const d of drops) addNodeAtClientPoint(d.nodeType, d.clientX, d.clientY, d.data)
    for (const add of adds) {
      if (typeof add === 'string') addNodeAtCenter(add)
      else if ('nodes' in add) addGroupAtCenter(add)
      else addNodeAtCenter(add.nodeType, add.data)
    }
  }
  watch(() => shown() && uiStore.pendingNodeDrops.length + uiStore.pendingNodeAdds.length > 0, (any) => { if (any) addQueued() })

  return { onDragOver, onDrop }
}
