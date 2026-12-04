/**
 * Drag a wire into empty space and get the nodes that fit its port; pick one to add it there,
 * wired (one undo step). The keyboard opens the same picker beside a node. Out of EditorView
 * (refactor 3.4); the view forwards Vue Flow's connect events.
 */
import { ref } from 'vue'
import type { XYPosition } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore, dataTypeMeta } from '@/stores/nodes'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { nodeTypeColor } from '@/utils/nodeColor'
import { suggestNodesForPort } from '@/utils/nodeSuggestions'
import { getPortType, areTypesCompatible } from '@/utils/connections'
import type { SuggestionItem } from '@/components/canvas/WireSuggestionPopover.vue'

export interface WireSuggestionDeps {
  /** Pane-relative screen point → flow coordinates (Vue Flow's `project`). */
  project: (point: XYPosition) => XYPosition
}

export function useWireSuggestions(deps: WireSuggestionDeps) {
  const flowsStore = useFlowsStore()
  const uiStore = useUIStore()
  const nodesStore = useNodesStore()
  const { startBatch, endBatch } = useFlowHistory()
  const project = deps.project

  // ── Drag-a-wire-into-empty-space → compatible-node suggestions ───────────────
  // When a wire is released on empty canvas (connectEnd fires without a preceding
  // connect), offer the nodes whose ports are type-compatible with the dragged-from
  // port; picking one inserts it at the drop point and auto-wires it.
  let connectionMade = false
  let connectOrigin: { nodeId: string; handleId: string; handleType: 'source' | 'target' } | null = null

  const wireSuggest = ref<{
    x: number
    y: number
    items: SuggestionItem[]
    originTypeLabel: string
    originGlyph: string
    originColor: string
    origin: { nodeId: string; handleId: string; direction: 'source' | 'target'; flowPosition: XYPosition }
  } | null>(null)

  function onStart(params: { nodeId?: string | null; handleId?: string | null; handleType?: 'source' | 'target' | null }) {
    connectionMade = false
    connectOrigin = params.nodeId && params.handleId
      ? { nodeId: params.nodeId, handleId: params.handleId, handleType: params.handleType ?? 'source' }
      : null
  }

  function onEnd(event?: MouseEvent | TouchEvent) {
    const origin = connectOrigin
    connectOrigin = null
    // A valid drop already made the connection; only empty-space drops open the picker.
    if (connectionMade || !origin || !event || !flowsStore.activeFlow) return
    const point = 'clientX' in event ? event : event.changedTouches[0]
    if (!point) return
    // Only offer suggestions on a drop onto the EMPTY pane — not onto a node or one
    // of the canvas UI overlays (minimap/controls/panels). elementFromPoint is used
    // (not event.target) because a touchend's target is the touchstart element, not
    // the element under the release point.
    const dropEl = document.elementFromPoint(point.clientX, point.clientY)
    if (dropEl?.closest('.vue-flow__node, .vue-flow__minimap, .vue-flow__controls, .vue-flow__panel')) return
    openWireSuggestions(origin, point)
  }

  function openWireSuggestions(
    origin: { nodeId: string; handleId: string; handleType: 'source' | 'target' },
    point: { clientX: number; clientY: number },
  ) {
    const node = flowsStore.activeFlow?.nodes.find(n => n.id === origin.nodeId)
    const nodeType = node?.data?.nodeType as string | undefined
    if (!nodeType) return

    const def = nodesStore.getDefinition(nodeType)
    const direction = origin.handleType === 'source' ? 'output' : 'input'
    const originType = getPortType(def, origin.handleId, direction, node?.data as Record<string, unknown>)
    if (!originType) return

    const suggestions = suggestNodesForPort(
      { type: originType, direction: origin.handleType },
      nodesStore.allDefinitions,
      areTypesCompatible,
    )
    if (suggestions.length === 0) return

    const items: SuggestionItem[] = suggestions.map(s => ({
      nodeType: s.nodeType,
      name: nodesStore.getDefinition(s.nodeType)?.name ?? s.nodeType,
      color: nodeTypeColor(s.nodeType, t => nodesStore.getDefinition(t)?.category),
      port: s.port,
    }))

    const meta = dataTypeMeta[originType]
    // Place the new node so its wired handle lands near the drop rather than the
    // node's top-left corner: nudge up to the first port row, and for an input-drag
    // shift left a node-width so the new node's OUTPUT edge (not its left corner)
    // meets the cursor. Offsets are applied in screen space, then projected.
    // `project` expects pane-relative coordinates, so subtract the pane's offset
    // (the canvas is inset by the left toolbar) — otherwise the node lands a
    // sidebar-width off.
    const NODE_W = 170, PORT_ROW = 20
    const ox = origin.handleType === 'target' ? -NODE_W : 0
    const pane = document.querySelector('.vue-flow__pane')?.getBoundingClientRect()
    const flowPosition = project({
      x: point.clientX + ox - (pane?.left ?? 0),
      y: point.clientY - PORT_ROW - (pane?.top ?? 0),
    })
    wireSuggest.value = {
      // Clamp so the popover stays fully on-screen near the drop point (reserve its
      // full height: header + input + the 260px max-height list + borders).
      x: Math.min(point.clientX, window.innerWidth - 252),
      y: Math.min(point.clientY, window.innerHeight - 344),
      items,
      originTypeLabel: meta?.label ?? originType,
      originGlyph: meta?.glyph ?? '',
      originColor: meta?.color ?? 'var(--color-neutral-400)',
      origin: {
        nodeId: origin.nodeId,
        handleId: origin.handleId,
        direction: origin.handleType,
        flowPosition,
      },
    }
  }

  function pickWireSuggestion(item: SuggestionItem) {
    const ctx = wireSuggest.value
    if (!ctx || !flowsStore.activeFlow) return

    const before = startBatch()
    const node = flowsStore.addNode(item.nodeType, ctx.origin.flowPosition)
    if (node) {
      // Wire origin → new node in the direction the wire was dragged.
      if (ctx.origin.direction === 'source') {
        flowsStore.addEdge(ctx.origin.nodeId, ctx.origin.handleId, node.id, item.port.id)
      } else {
        flowsStore.addEdge(node.id, item.port.id, ctx.origin.nodeId, ctx.origin.handleId)
      }
      uiStore.selectNodes([node.id])
    }
    endBatch(before, 'Add connected node')
    closeWireSuggestions()
  }

  function closeWireSuggestions() {
    wireSuggest.value = null
    // Return focus to the canvas host so keyboard users aren't stranded.
    document.getElementById('flow-canvas-panel')?.focus()
  }

  // Keyboard entry point (canvas `n` during a wire): open the picker beside the
  // source node — the keyboard equivalent of dropping a wire on empty canvas.
  function openWireSuggestionsForNode(origin: { nodeId: string; handleId: string; handleType: 'source' }) {
    const el = document.querySelector<HTMLElement>(`.vue-flow__node[data-id="${origin.nodeId}"]`)
    const r = el?.getBoundingClientRect()
    const point = r
      ? { clientX: r.right + 24, clientY: r.top }
      : { clientX: window.innerWidth / 2, clientY: window.innerHeight / 2 }
    openWireSuggestions(origin, point)
  }

  /** A connection was made: the wire wasn't dropped on empty space. */
  function onConnected() {
    connectionMade = true
  }

  return { wireSuggest, onStart, onEnd, onConnected, openWireSuggestions, pickWireSuggestion, closeWireSuggestions, openWireSuggestionsForNode }
}
