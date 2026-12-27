<script setup lang="ts">
import { ref, onMounted, onUnmounted, onActivated, onDeactivated, watch, markRaw } from 'vue'
import { VueFlow, useVueFlow, Panel, ConnectionMode } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls, ControlButton } from '@vue-flow/controls'
import { Eye, Network } from '@lucide/vue'
import { MiniMap } from '@vue-flow/minimap'
import type { Connection, NodeChange } from '@vue-flow/core'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import '@vue-flow/minimap/dist/style.css'

// Named so <KeepAlive :include="['EditorView']"> in App.vue caches this view —
// keeps the graph (and a running Emulator node) alive when switching to Controls.
defineOptions({ name: 'EditorView' })

import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { flowSnippets } from '@/data/flow-snippets'
import { nodeTypeColor } from '@/utils/nodeColor'
import FlowPreview from '@/components/preview/FlowPreview.vue'
import AnimatedEdge from '@/components/edges/AnimatedEdge.vue'
import WireSuggestionPopover from '@/components/canvas/WireSuggestionPopover.vue'
import SubflowBreadcrumb from '@/components/canvas/SubflowBreadcrumb.vue'
import SnippetSteps from '@/components/canvas/SnippetSteps.vue'
import SubflowNameDialog from '@/components/canvas/SubflowNameDialog.vue'
import { isWireInFlow, validateConnection } from '@/utils/connections'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useGraphEdits } from '@/composables/useGraphEdits'
import { useClipboardActions } from '@/composables/useClipboardActions'
import { useSubflowActions } from '@/composables/useSubflowActions'
import { useWireSuggestions } from '@/composables/useWireSuggestions'
import { useNodeDrop } from '@/composables/useNodeDrop'
import { useSnippetPlacement, PLACE_NODE } from '@/composables/useSnippetPlacement'
import { useEditorShortcuts } from '@/composables/useEditorShortcuts'
import { setAgentEditorEnv } from '@/services/agentTools'
import { useCanvasKeyboard } from '@/composables/useCanvasKeyboard'
import { useAutoArrange } from '@/composables/useAutoArrange'
import { useOwnElements } from '@/composables/useOwnElements'
import { getCustomNodeLoader } from '@/services/customNodes'

// Import node registry
import { initializeNodeRegistry, nodeTypes } from '@/registry'
import { hostsSubflow } from '@/engine/expandGraph'

/** The farthest out the canvas zooms, by hand or to show an agent's change. */
const MIN_ZOOM = 0.1

// History for undo/redo
const { startBatch, endBatch } = useFlowHistory()

// Connection validation message
const connectionError = ref<string | null>(null)
let connectionErrorTimeout: ReturnType<typeof setTimeout> | null = null

const flowsStore = useFlowsStore()
useOwnElements(() => flowsStore.activeFlow)
const graphEdits = useGraphEdits()
const uiStore = useUIStore()
const nodesStore = useNodesStore()

const vueFlow = useVueFlow()
const {
  onConnect,
  onConnectStart,
  onConnectEnd,
  addEdges,
  onNodeDragStart,
  onNodeDragStop,
  onPaneReady,
  onPaneClick,
  onNodeClick,
  onNodeDoubleClick,
  project,
  fitView,
  setCenter,
  setViewport,
  getViewport,
  flowToScreenCoordinate,
  getSelectedEdges,
} = vueFlow

// The canvas keyboard model (navigate / move / wire, WCAG 2.1.1) lives in a
// composable; EditorView just binds it to the host and the live region.
const { canvasAnnounce, onCanvasKeydown, onCanvasFocus, onCanvasBlur } = useCanvasKeyboard({
  setCenter, getViewport, flowToScreenCoordinate, addEdges, startBatch, endBatch, showConnectionError,
  suggestNodeFromWire: (origin) => openWireSuggestionsForNode(origin),
})

// Delete, copy, cut, paste, duplicate (one undo step each) and the window paste event.
const { deleteSelected, copySelectedNodes, cutSelectedNodes, duplicateSelectedNodes, onPaste, selectOnCanvas } = useClipboardActions({
  selectedEdgeIds: () => getSelectedEdges.value.map(e => e.id),
  getViewport,
})

// Make a subflow from the selection (with its name dialog), open one, unpack one.
const {
  subflowNameModal,
  createSubflowFromSelection, cancelSubflowName, confirmSubflowName, editSelectedSubflow, unpackSelectedSubflow,
} = useSubflowActions({ showError: showConnectionError, selectOnCanvas })

// Tidy graph (layered auto-arrange; one undo step). Uses Vue Flow's measured
// node sizes where available; reframes the canvas after a whole-flow tidy.
const { arrange: tidyGraph } = useAutoArrange({
  getDimensions: (id) => vueFlow.findNode(id)?.dimensions,
  // Vue Flow syncs v-model positions a tick later; frame after it has them.
  onArranged: (_ids, scope) => { if (scope === 'all') setTimeout(() => fitView({ padding: 0.2, duration: 200 }), 60) },
})

// Window shortcuts (Ctrl/Cmd + Z, C, X, D, G, E, A; Delete; ?; Shift+Alt+L).
// Kept alive on the Control Panel: the shortcuts work only while this view is on screen.
const onScreen = ref(true)
onActivated(() => { onScreen.value = true })
onDeactivated(() => { onScreen.value = false })
const { handleKeyDown } = useEditorShortcuts({
  copySelectedNodes, cutSelectedNodes, duplicateSelectedNodes, deleteSelected,
  createSubflowFromSelection, editSelectedSubflow, unpackSelectedSubflow, tidyGraph,
}, () => onScreen.value)

// Track drag state for undo/redo
const dragStartSnapshot = ref<ReturnType<typeof startBatch>>(null)

// Edge types - use markRaw to prevent Vue reactivity warnings
const edgeTypes = {
  animated: markRaw(AnimatedEdge),
}

// Initialize node registry (registers all built-in nodes)
initializeNodeRegistry()

// Track initialization state
const isInitializing = ref(true)

// Initialize flows on mount
onMounted(async () => {
  // Picker-first first-run: land new users on the empty canvas's template picker
  // rather than auto-loading the full demo. The demo stays one click away via the
  // empty state's "Open the full Starter Flow" CTA (openStarterFlow). This is the
  // UX-audit recommendation — see docs/agents/UX_EXPERIENCE_AUDIT_2026-07-13.md.
  if (!flowsStore.activeFlow) {
    flowsStore.createFlow('My First Flow')
  }
  isInitializing.value = false
})

// Connection validation, for new wires: one already in the flow stays (see isWireInFlow).
function isValidConnection(connection: Connection): boolean {
  if (isWireInFlow(connection, flowsStore.activeFlow?.edges ?? [])) return true
  const result = validateConnection(
    connection,
    (nodeType) => nodesStore.getDefinition(nodeType),
    (nodeId) => flowsStore.activeFlow?.nodes.find(n => n.id === nodeId)?.data as Record<string, unknown> | undefined
  )

  if (!result.valid && result.reason) {
    showConnectionError(result.reason)
  }

  return result.valid
}

function showConnectionError(message: string) {
  connectionError.value = message
  if (connectionErrorTimeout) {
    clearTimeout(connectionErrorTimeout)
  }
  connectionErrorTimeout = setTimeout(() => {
    connectionError.value = null
  }, 2000)
}

// Get node color for MiniMap based on category
function getNodeMinimapColor(node: { data?: Record<string, unknown> }): string {
  const nodeType = node.data?.nodeType as string | undefined
  if (!nodeType) return 'var(--color-neutral-400)'
  return nodeTypeColor(nodeType, (t) => nodesStore.getDefinition(t)?.category)
}

// ============================================================================
// Event Handlers
// ============================================================================

// Drag a wire into empty space → the nodes that fit (and the keyboard's `n` during a wire).
const wireSuggestions = useWireSuggestions({ project })
const { wireSuggest, pickWireSuggestion, closeWireSuggestions, openWireSuggestionsForNode } = wireSuggestions
onConnectStart((params) => wireSuggestions.onStart(params))
onConnectEnd((event) => wireSuggestions.onEnd(event))

// Drops from the sidebar, queued pointer drags, tap-to-add from the palette.
const { onDragOver, onDrop } = useNodeDrop({ project })

// Example flows: starter cards, placement under the pointer, open as a new flow, the Starter Flow.
const {
  starterTemplates, templateNodeColor, starterRequirements, insertStarterTemplate,
  placingSnippet, placePointer, placementGhost, stopPlacementListeners, openStarterFlow,
} = useSnippetPlacement(vueFlow)

// Handle connections
onConnect((connection: Connection) => {
  wireSuggestions.onConnected()
  addEdges([connection])
  if (flowsStore.activeFlow) graphEdits.connect(connection)
})

// Handle node drag start - capture state for undo
onNodeDragStart(() => {
  dragStartSnapshot.value = startBatch()
})

// Handle node drag stop - update position and record history
onNodeDragStop(({ node }) => {
  flowsStore.updateNodePosition(node.id, node.position)
  // updateNodePosition skips dirty (it fires per-frame during drag); mark dirty
  // once here on drag stop so the new layout actually autosaves/persists.
  flowsStore.markDirty()

  // Record history for the position change
  if (dragStartSnapshot.value) {
    endBatch(dragStartSnapshot.value, 'Move node')
    dragStartSnapshot.value = null
  }
})

// Focus a node on request (the loading indicator, the model prompt): select it and pan to it.
watch(
  () => uiStore.focusNodeRequest?.nonce,
  () => {
    const id = uiStore.focusNodeRequest?.id
    const node = id ? flowsStore.activeFlow?.nodes.find((n) => n.id === id) : undefined
    if (!node) return
    uiStore.selectNodes([node.id])
    vueFlow.setCenter(node.position.x + 100, node.position.y + 60, { zoom: Math.max(0.8, vueFlow.viewport.value.zoom), duration: 300 })
  },
)

// Stepping into or out of a subflow shows the whole of it: the canvas keeps one viewport for every
// flow, so a subflow would otherwise open wherever the parent was panned to.
watch(
  () => flowsStore.activeFlowId,
  (id, prev) => {
    const subflow = (fid: string | null | undefined) => !!fid && !!flowsStore.getFlowById(fid)?.isSubflow
    if (subflow(id) || subflow(prev)) setTimeout(() => fitView({ padding: 0.3, duration: 150 }), 60)
  },
)

// Sync zoom with UI store
watch(
  () => uiStore.zoom,
  (zoom) => {
    const viewport = getViewport()
    setViewport({ ...viewport, zoom })
  }
)

// Fit view on pane ready
onPaneReady(() => {
  if (flowsStore.activeNodes.length > 0) {
    fitView({ padding: 0.2 })
  }
})

// Watch for selection changes from Vue Flow
watch(
  () => vueFlow.getSelectedNodes.value,
  (nodes) => {
    const selectedIds = nodes.map(n => n.id)
    uiStore.selectNodes(selectedIds)

    // Set inspected node to first selected (or clear if none)
    if (selectedIds.length === 1) {
      uiStore.setInspectedNode(selectedIds[0])
    } else if (selectedIds.length === 0) {
      uiStore.setInspectedNode(null)
    }
  }
)

// Handle pane click (clear selection)
onPaneClick(() => {
  uiStore.clearSelection()
  uiStore.setInspectedNode(null)
})

// Handle node click for inspection
// Double-click a Subflow node to step into its subflow (the label has its own double-click).
onNodeDoubleClick(({ node }) => {
  const id = hostsSubflow(node.data?.nodeType) ? node.data.subflowId : undefined
  if (typeof id === 'string' && flowsStore.enterSubflow(id)) uiStore.clearSelection()
})

onNodeClick(({ node, event }) => {
  // If not holding shift, inspect this node
  if (!event.shiftKey) {
    uiStore.setInspectedNode(node.id)
  }
})

// Handle node changes (including deletion)
function onNodesChange(changes: NodeChange[]) {
  const removals = changes.filter(c => c.type === 'remove')

  if (removals.length > 0) {
    // Record history before deletion
    const before = startBatch()

    for (const change of removals) {
      // Node was deleted, sync with our store
      flowsStore.removeNode(change.id)
      uiStore.removeFromSelection(change.id)
      if (uiStore.inspectedNode === change.id) {
        uiStore.setInspectedNode(null)
      }
    }

    endBatch(before, `Delete ${removals.length} node${removals.length > 1 ? 's' : ''}`)
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleKeyDown)
  window.addEventListener('paste', onPaste)

  // AI agent tools (installed in App.vue) place and frame nodes on this canvas while it's mounted.
  setAgentEditorEnv({
    dimensions: (id) => vueFlow.findNode(id)?.dimensions,
    viewCenter: () => {
      const pane = document.querySelector('.vue-flow__pane') as HTMLElement | null
      const rect = pane?.getBoundingClientRect()
      return project(rect ? { x: rect.width / 2, y: rect.height / 2 } : { x: 400, y: 300 })
    },
    // Keep an agent's change in view without zooming in on it: nothing moves when it is already on
    // screen; otherwise the view pans to it, zooming out only as far as it takes to fit. (Fitting the
    // bounds of one small new node used to zoom to 400%, out of sight of the rest of the flow.)
    frame: (ids) => {
      setTimeout(() => {
        const nodes = flowsStore.activeFlow?.nodes.filter((n) => !ids?.length || ids.includes(n.id)) ?? []
        const pane = (document.querySelector('.vue-flow__pane') as HTMLElement | null)?.getBoundingClientRect()
        // A collapsed pane (a phone's keyboard, a docked panel) has no room to fit anything in.
        if (nodes.length === 0 || !pane || pane.width < 120 || pane.height < 120) return
        const size = (id: string) => vueFlow.findNode(id)?.dimensions ?? PLACE_NODE
        const x0 = Math.min(...nodes.map((n) => n.position.x))
        const y0 = Math.min(...nodes.map((n) => n.position.y))
        const x1 = Math.max(...nodes.map((n) => n.position.x + size(n.id).width))
        const y1 = Math.max(...nodes.map((n) => n.position.y + size(n.id).height))
        const { x, y, zoom } = vueFlow.viewport.value
        const margin = 24
        const onScreen = x0 * zoom + x >= margin && y0 * zoom + y >= margin &&
          x1 * zoom + x <= pane.width - margin && y1 * zoom + y <= pane.height - margin
        if (onScreen) return
        const fit = Math.min((pane.width - 2 * margin) / (x1 - x0), (pane.height - 2 * margin) / (y1 - y0))
        // No further out than the canvas lets you zoom by hand: past that, centre on them.
        void vueFlow.setCenter((x0 + x1) / 2, (y0 + y1) / 2, { zoom: Math.max(MIN_ZOOM, Math.min(zoom, fit)), duration: 200 })
      }, 80)
    },
  })

  // Initialize custom node loader (loads custom nodes from custom-nodes folder)
  try {
    const customNodeLoader = getCustomNodeLoader()
    await customNodeLoader.initialize()

    // Log any load errors
    const errors = customNodeLoader.getLoadErrors()
    if (errors.length > 0) {
      console.warn('Custom node load errors:', errors)
    }
  } catch (error) {
    console.error('Failed to initialize custom node loader:', error)
  }
})

onUnmounted(() => {
  setAgentEditorEnv(null)
  window.removeEventListener('keydown', handleKeyDown)
  window.removeEventListener('paste', onPaste)
  stopPlacementListeners()
  uiStore.cancelSnippetPlacement()
  // Clear any pending connection error timeout
  if (connectionErrorTimeout) {
    clearTimeout(connectionErrorTimeout)
    connectionErrorTimeout = null
  }
})
</script>

<template>
  <div
    id="flow-canvas-panel"
    class="editor-view"
    role="application"
    tabindex="0"
    aria-roledescription="node canvas"
    :aria-label="`Node canvas, ${flowsStore.activeNodes.length} nodes`"
    :aria-valuetext="canvasAnnounce"
    @focus="onCanvasFocus"
    @blur="onCanvasBlur"
    @keydown="onCanvasKeydown"
  >
    <!-- Polite live region: announces cursor movement, selection, etc. to AT. -->
    <span
      class="sr-only"
      aria-live="polite"
    >{{ canvasAnnounce }}</span>
    <SubflowBreadcrumb />
    <SnippetSteps />
    <VueFlow
      v-if="flowsStore.activeFlow"
      v-model:nodes="flowsStore.activeFlow.nodes"
      v-model:edges="flowsStore.activeFlow.edges"
      :node-types="nodeTypes"
      :edge-types="edgeTypes"
      :default-edge-options="{
        type: 'animated',
      }"
      :is-valid-connection="isValidConnection"
      :connection-mode="ConnectionMode.Loose"
      :snap-to-grid="uiStore.snapToGrid"
      :snap-grid="[uiStore.gridSize, uiStore.gridSize]"
      :connection-line-style="{ stroke: 'var(--color-primary-400)', strokeWidth: 2 }"
      :selection-key-code="'Shift'"
      :multi-selection-key-code="['Meta', 'Control']"
      :delete-key-code="'Delete'"
      :edges-updatable="true"
      :selectable-edges="true"
      :only-render-visible-elements="true"
      :min-zoom="MIN_ZOOM"
      :max-zoom="4"
      fit-view-on-init
      class="flow-canvas"
      @dragover="onDragOver"
      @drop="onDrop"
      @nodes-change="onNodesChange"
    >
      <Background
        v-if="uiStore.showGrid"
        :gap="uiStore.gridSize"
        :size="1"
        pattern-color="var(--color-neutral-300)"
      />

      <Controls
        position="bottom-right"
        :show-zoom="true"
        :show-fit-view="true"
        :show-interactive="false"
      >
        <!-- On-wire debugging: toggle the live per-port value overlay. -->
        <ControlButton
          class="port-values-toggle"
          :class="{ 'is-active': uiStore.showPortValues }"
          title="Show live port values"
          aria-label="Show live port values on output ports"
          :aria-pressed="uiStore.showPortValues"
          @click="uiStore.togglePortValues()"
        >
          <Eye :size="14" />
        </ControlButton>
        <!-- Tidy graph: layered auto-arrange (selection if 2+ selected, else all). -->
        <ControlButton
          class="tidy-graph-btn"
          title="Tidy graph (Shift+Alt+L)"
          aria-label="Tidy graph: auto-arrange the selection, or the whole flow"
          @click="tidyGraph()"
        >
          <Network :size="14" />
        </ControlButton>
      </Controls>

      <MiniMap
        v-if="uiStore.showMinimap && flowsStore.activeNodes.length > 0"
        position="bottom-left"
        :pannable="true"
        :zoomable="true"
        :node-color="getNodeMinimapColor"
      />

      <Panel
        position="top-right"
        class="canvas-panel"
      >
        <div class="panel-info">
          <span>{{ flowsStore.activeNodes.length }} nodes</span>
          <span>{{ flowsStore.activeEdges.length }} connections</span>
        </div>
      </Panel>
    </VueFlow>

    <!-- Example flow being placed: follows the pointer until a click drops it -->
    <Teleport to="body">
      <div
        v-if="placementGhost && placePointer"
        class="snippet-ghost"
        :style="{ left: `${placePointer.x}px`, top: `${placePointer.y}px` }"
        aria-hidden="true"
      >
        <svg
          class="snippet-ghost-wires"
          overflow="visible"
        >
          <line
            v-for="(l, i) in placementGhost.lines"
            :key="i"
            :x1="l.x1"
            :y1="l.y1"
            :x2="l.x2"
            :y2="l.y2"
          />
        </svg>
        <div
          v-for="(r, i) in placementGhost.rects"
          :key="i"
          class="snippet-ghost-node"
          :style="{ left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, borderColor: templateNodeColor(r.type) }"
        />
      </div>
    </Teleport>
    <div
      v-if="placingSnippet"
      class="snippet-ghost-label"
      role="status"
    >
      Click to place <strong>{{ placingSnippet.name }}</strong> · Esc to cancel
    </div>

    <!-- Empty state -->
    <div
      v-if="flowsStore.activeNodes.length === 0"
      class="empty-state canvas-empty-state"
      @dragover="onDragOver"
      @drop="onDrop"
    >
      <h2 class="empty-title">
        Start from a template
      </h2>
      <p class="empty-hint">
        Pick a starter flow, or drag nodes from the sidebar to build your own.
      </p>
      <div class="starter-templates">
        <button
          v-for="template in starterTemplates"
          :key="template.id"
          class="starter-template"
          @click="insertStarterTemplate(template.id)"
        >
          <FlowPreview
            class="starter-thumb"
            :nodes="template.nodes"
            :edges="template.edges"
            :get-color="templateNodeColor"
          />
          <span class="starter-name">{{ template.name }}</span>
          <span
            class="starter-desc"
            :title="template.description"
          >{{ template.description }}</span>
          <span
            v-if="template.requires?.length"
            class="starter-needs"
          >Needs: {{ starterRequirements(template) }}</span>
        </button>
      </div>
      <div class="empty-actions">
        <button
          class="browse-examples"
          @click="uiStore.openNodeExplorer('snippets')"
        >
          Browse all {{ flowSnippets.length }} example flows →
        </button>
        <button
          class="open-starter-flow"
          @click="openStarterFlow()"
        >
          ✨ Open the full demo — live 3D, a playable synth, and hand tracking
        </button>
        <button
          class="browse-library"
          @click="uiStore.openNodeExplorer('nodes')"
        >
          Browse the node library
        </button>
      </div>
    </div>

    <!-- Connection error toast -->
    <Transition name="toast">
      <div
        v-if="connectionError"
        class="connection-error"
        role="alert"
      >
        {{ connectionError }}
      </div>
    </Transition>

    <!-- Name-a-new-subflow modal (replaces window.prompt) -->
    <SubflowNameDialog
      v-model:name="subflowNameModal.name"
      :open="subflowNameModal.visible"
      :request="subflowNameModal.request"
      @confirm="confirmSubflowName"
      @cancel="cancelSubflowName"
    />

    <!-- Drag-a-wire-into-empty-space → compatible-node suggestions -->
    <Teleport to="body">
      <WireSuggestionPopover
        v-if="wireSuggest"
        :items="wireSuggest.items"
        :x="wireSuggest.x"
        :y="wireSuggest.y"
        :origin-type-label="wireSuggest.originTypeLabel"
        :origin-glyph="wireSuggest.originGlyph"
        :origin-color="wireSuggest.originColor"
        @pick="pickWireSuggestion"
        @close="closeWireSuggestions"
      />
    </Teleport>
  </div>
</template>

<style scoped>
.snippet-ghost {
  position: fixed;
  z-index: 3000;
  pointer-events: none;
}

.snippet-ghost-node {
  position: absolute;
  border: 2px dashed var(--color-neutral-500);
  background: color-mix(in srgb, var(--color-neutral-0) 55%, transparent);
  border-radius: var(--radius-xs);
}

.snippet-ghost-wires {
  position: absolute;
  left: 0;
  top: 0;
  width: 1px;
  height: 1px;
  overflow: visible;
}

.snippet-ghost-wires line {
  stroke: var(--color-neutral-500);
  stroke-width: 1.5;
  stroke-dasharray: 4 3;
}

.snippet-ghost-label {
  position: absolute;
  top: var(--space-3);
  left: 50%;
  transform: translateX(-50%);
  z-index: 20;
  padding: var(--space-2) var(--space-3);
  background: var(--color-neutral-800);
  color: var(--color-neutral-0);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  pointer-events: none;
}

.editor-view {
  width: 100%;
  height: 100%;
  position: relative;
}

/* Keyboard focus ring on the canvas host. Inset because the host is full-bleed.
   :focus-visible only (mouse clicks into the canvas stay ring-free). */
.editor-view:focus {
  outline: none;
}
.editor-view:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: -2px;
}

/* Visually-hidden live region (screen-reader only). */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* Keyboard cursor ring — the roved node (distinct from the solid selected ring). */
.flow-canvas :deep(.vue-flow__node.kbd-cursor) {
  outline: 2px dashed var(--color-primary-400);
  outline-offset: 4px;
  border-radius: 2px;
}

.flow-canvas {
  width: 100%;
  height: 100%;
  background: var(--canvas-background);
}

/* Touch: bigger connection handles so they can be tapped/dragged with a finger.
   Only applies on coarse pointers, so desktop visuals are unchanged. */
@media (pointer: coarse) {
  .flow-canvas :deep(.vue-flow__handle) {
    width: 18px;
    height: 18px;
  }
}

/* Override Vue Flow styles */
.flow-canvas :deep(.vue-flow__background) {
  background: var(--canvas-background);
}

.flow-canvas :deep(.vue-flow__controls) {
  box-shadow: var(--shadow-subtle);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-none);
}

.flow-canvas :deep(.vue-flow__controls-button) {
  background: var(--color-neutral-0);
  border: none;
  border-bottom: 1px solid var(--color-neutral-200);
}

.flow-canvas :deep(.vue-flow__controls-button:hover) {
  background: var(--color-neutral-100);
}

/* On-wire debugging toggle: highlight when active. */
.flow-canvas :deep(.vue-flow__controls-button.port-values-toggle.is-active) {
  background: var(--color-primary-500);
  color: var(--color-neutral-0);
}

.flow-canvas :deep(.vue-flow__controls-button.port-values-toggle.is-active svg) {
  stroke: var(--color-neutral-0);
}

.flow-canvas :deep(.vue-flow__minimap) {
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-none);
  box-shadow: var(--shadow-subtle);
}

.canvas-panel {
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  padding: var(--space-2) var(--space-3);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.panel-info {
  display: flex;
  gap: var(--space-4);
}

.empty-state {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  width: min(720px, 90vw);
  text-align: center;
  color: var(--color-neutral-400);
  font-size: var(--font-size-base);
  /* The overlay itself stays click-through so empty canvas around the widget still
     pans; only the interactive controls below opt back into pointer events. */
  pointer-events: none;
}

.empty-title {
  margin: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-600);
}

.empty-hint {
  margin: 0;
  font-size: var(--font-size-sm);
  /* neutral-600 (not the inherited neutral-400) so the first line a new user reads clears
     the WCAG AA 4.5:1 contrast floor on the light canvas. */
  color: var(--color-neutral-600);
}

.starter-templates {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
  width: 100%;
}

.starter-thumb {
  width: 100%;
  height: 48px;
  margin-bottom: var(--space-2);
  background: var(--color-neutral-50);
  border-radius: var(--radius-xs);
}

.starter-template {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-3);
  text-align: left;
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-sm);
  cursor: pointer;
  pointer-events: auto;
  transition: border-color 0.1s, box-shadow 0.1s;
}

.starter-template:hover {
  border-color: var(--color-primary-400);
  box-shadow: 2px 2px 0 0 var(--color-neutral-200);
}

.starter-name {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-800);
}

.starter-desc {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
  line-height: 1.3;
  /* Long descriptions are cut (full text on hover) so the six cards stay one height. */
  display: -webkit-box;
  -webkit-line-clamp: 4;
  line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* Permission / hardware hint, so a camera or mic prompt is never a surprise. */
.starter-needs {
  margin-top: var(--space-1);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-600);
}

@media (max-width: 640px) {
  .starter-templates {
    grid-template-columns: repeat(2, 1fr);
  }
}

.browse-library {
  padding: var(--space-2) var(--space-3);
  font-size: var(--font-size-sm);
  color: var(--color-primary-600);
  background: none;
  border: none;
  cursor: pointer;
  pointer-events: auto;
  text-decoration: underline;
}

.browse-library:hover {
  color: var(--color-primary-700);
}

.empty-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

.browse-examples {
  padding: 8px 16px;
  font-size: var(--font-size-sm);
  font-weight: 600;
  color: #fff;
  background: var(--color-primary-600);
  border: none;
  border-radius: 6px;
  cursor: pointer;
  pointer-events: auto;
}

.browse-examples:hover {
  background: var(--color-primary-700);
}

.open-starter-flow {
  padding: 8px 16px;
  font-size: var(--font-size-sm);
  font-weight: 600;
  color: var(--color-primary-700);
  background: transparent;
  border: 1px solid var(--color-primary-600);
  border-radius: 6px;
  cursor: pointer;
  pointer-events: auto;
}

.open-starter-flow:hover {
  background: var(--color-primary-50);
}

.connection-error {
  position: absolute;
  bottom: var(--space-6);
  left: 50%;
  transform: translateX(-50%);
  background: var(--color-error);
  color: var(--color-neutral-0);
  padding: var(--space-2) var(--space-4);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  box-shadow: var(--shadow-offset);
  z-index: 100;
}

.toast-enter-active,
.toast-leave-active {
  transition: all 0.2s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(10px);
}
</style>

<style>
/* Example flow placement: crosshair everywhere while the outline follows the pointer. */
body.latch-placing-snippet,
body.latch-placing-snippet * {
  cursor: crosshair !important;
}
</style>
