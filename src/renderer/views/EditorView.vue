<script setup lang="ts">
/**
 * The editor: the node canvas, wired to the stores. What it does lives in its composables (what a
 * person does on it, its views, keys, clipboard, subflows, examples); what lies over it in `canvas/`.
 */
import { ref, onMounted, onUnmounted, onActivated, onDeactivated, watch, markRaw } from 'vue'
import { VueFlow, useVueFlow, Panel, ConnectionMode } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { MiniMap } from '@vue-flow/minimap'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import '@vue-flow/minimap/dist/style.css'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { nodeTypes } from '@/registry'
import { nodeTypeColor } from '@/utils/nodeColor'
import { plural } from '@/utils/plural'
import AnimatedEdge from '@/components/edges/AnimatedEdge.vue'
import CanvasControls from '@/components/canvas/CanvasControls.vue'
import CanvasMessage from '@/components/canvas/CanvasMessage.vue'
import EmptyCanvas from '@/components/canvas/EmptyCanvas.vue'
import SnippetGhost from '@/components/canvas/SnippetGhost.vue'
import SnippetSteps from '@/components/canvas/SnippetSteps.vue'
import SubflowBreadcrumb from '@/components/canvas/SubflowBreadcrumb.vue'
import WireSuggestionPopover from '@/components/canvas/WireSuggestionPopover.vue'
import NameDialog from '@/components/modals/NameDialog.vue'
import { useAutoArrange } from '@/composables/useAutoArrange'
import { useCanvasEvents } from '@/composables/useCanvasEvents'
import { useCanvasKeyboard } from '@/composables/useCanvasKeyboard'
import { useCanvasMessage } from '@/composables/useCanvasMessage'
import { FAR_ZOOM, MAX_ZOOM, MIN_ZOOM, useCanvasViews } from '@/composables/useCanvasViews'
import { useClipboardActions } from '@/composables/useClipboardActions'
import { useEditorShortcuts } from '@/composables/useEditorShortcuts'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useNodeDrop } from '@/composables/useNodeDrop'
import { useOwnElements } from '@/composables/useOwnElements'
import { useSnippetPlacement } from '@/composables/useSnippetPlacement'
import { useSubflowActions } from '@/composables/useSubflowActions'
import { useWireSuggestions } from '@/composables/useWireSuggestions'
import { setAgentEditorEnv } from '@/services/agentTools'

// Named so <KeepAlive :include="['EditorView']"> in App.vue caches this view —
// keeps the graph (and a running Emulator node) alive when switching to Controls.
defineOptions({ name: 'EditorView' })

const flowsStore = useFlowsStore()
const uiStore = useUIStore()
const nodesStore = useNodesStore()
useOwnElements(() => flowsStore.activeFlow)

const vueFlow = useVueFlow()
const { addEdges, project, setCenter, getViewport, flowToScreenCoordinate, getSelectedEdges } = vueFlow

// Kept alive while another view is open: its shortcuts, and what the rest of the app asks of the
// canvas, are for when it's on screen.
const onScreen = ref(true)
onActivated(() => { onScreen.value = true })
onDeactivated(() => { onScreen.value = false })
const paneReady = ref(false)
const shown = () => paneReady.value && onScreen.value

const { message, say } = useCanvasMessage()
const { isValidConnection, onNodesChange } = useCanvasEvents(vueFlow, say, shown)

// Each flow's own view, and bringing things into view.
const { showWhole, reveal, restore } = useCanvasViews(vueFlow)
// The status bar shows the canvas's zoom, and it's outside Vue Flow.
watch(() => vueFlow.viewport.value.zoom, (zoom) => { uiStore.zoom = zoom }, { immediate: true })

// Drag a wire into empty space → the nodes that fit (and the keyboard's `n` during a wire).
const wireSuggestions = useWireSuggestions({ project })
const { wireSuggest, pickWireSuggestion, closeWireSuggestions, openWireSuggestionsForNode } = wireSuggestions
vueFlow.onConnectStart((params) => wireSuggestions.onStart(params))
vueFlow.onConnect(() => wireSuggestions.onConnected())
vueFlow.onConnectEnd((event) => wireSuggestions.onEnd(event))

// The canvas by keyboard: navigate, move, wire (WCAG 2.1.1).
const { startBatch, endBatch } = useFlowHistory()
const { canvasAnnounce, onCanvasKeydown, onCanvasFocus, onCanvasBlur } = useCanvasKeyboard({
  setCenter, getViewport, flowToScreenCoordinate, addEdges, startBatch, endBatch, showConnectionError: say,
  suggestNodeFromWire: openWireSuggestionsForNode,
})

// Delete, copy, cut, paste, duplicate (one undo step each) and the window paste event.
const { deleteSelected, copySelectedNodes, cutSelectedNodes, duplicateSelectedNodes, onPaste } = useClipboardActions({
  selectedEdgeIds: () => getSelectedEdges.value.map(e => e.id),
  getViewport,
})

// Make a subflow from the selection (with its name dialog), open one, unpack one.
const {
  subflowNameModal,
  createSubflowFromSelection, cancelSubflowName, confirmSubflowName, editSelectedSubflow, unpackSelectedSubflow,
} = useSubflowActions({ showError: say })

// Tidy up, by the nodes' measured sizes where there are any; one undo step.
const { arrange: tidyGraph } = useAutoArrange({
  getDimensions: (id) => vueFlow.findNode(id)?.dimensions,
  onArranged: (_ids, scope) => { if (scope === 'all') showWhole(200) },
})

// Drops from the sidebar, queued pointer drags, and what the palette and the dialogs add.
const { onDragOver, onDrop } = useNodeDrop({ project, shown })
vueFlow.onPaneReady(() => {
  restore()
  paneReady.value = true
})

const { startFrom, placingSnippet, placePointer, placementGhost, openStarterFlow } = useSnippetPlacement(vueFlow, { showWhole, shown })

// Window shortcuts (Ctrl/Cmd + Z, C, X, D, G, E, A; Delete; ?; Shift+Alt+L).
const { handleKeyDown } = useEditorShortcuts({
  copySelectedNodes, cutSelectedNodes, duplicateSelectedNodes, deleteSelected,
  createSubflowFromSelection, editSelectedSubflow, unpackSelectedSubflow, tidyGraph,
}, () => onScreen.value)

const edgeTypes = { animated: markRaw(AnimatedEdge) }

function minimapColor(node: { data?: Record<string, unknown> }): string {
  const nodeType = node.data?.nodeType
  return typeof nodeType === 'string' ? nodeTypeColor(nodeType, (t) => nodesStore.getDefinition(t)?.category) : 'var(--color-neutral-400)'
}

onMounted(() => {
  // A new user lands on the empty canvas's starters, not in the full demo (it's one click away there).
  if (!flowsStore.activeFlow) flowsStore.createFlow('My First Flow')

  window.addEventListener('keydown', handleKeyDown)
  window.addEventListener('paste', onPaste)

  // AI agent tools (installed in App.vue) place and frame nodes on this canvas while it's mounted.
  setAgentEditorEnv({
    dimensions: (id) => vueFlow.findNode(id)?.dimensions,
    viewCenter: () => {
      const rect = document.querySelector('.vue-flow__pane')?.getBoundingClientRect()
      return project(rect ? { x: rect.width / 2, y: rect.height / 2 } : { x: 400, y: 300 })
    },
    // Vue Flow has the change's nodes, and their sizes, a moment later.
    frame: (ids) => { setTimeout(() => reveal(ids), 80) },
  })
})

onUnmounted(() => {
  setAgentEditorEnv(null)
  window.removeEventListener('keydown', handleKeyDown)
  window.removeEventListener('paste', onPaste)
})
</script>

<template>
  <div
    id="flow-canvas-panel"
    class="editor-view"
    role="application"
    tabindex="0"
    aria-roledescription="node canvas"
    :aria-label="`Node canvas, ${plural(flowsStore.activeNodes.length, 'node')}`"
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
      :max-zoom="MAX_ZOOM"
      class="flow-canvas"
      :class="{ far: vueFlow.viewport.value.zoom < FAR_ZOOM }"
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

      <!-- (an empty canvas has nothing to zoom or count, and its starter needs the room) -->
      <CanvasControls
        v-if="flowsStore.activeNodes.length > 0"
        @fit="showWhole(200)"
        @tidy="tidyGraph()"
      />

      <MiniMap
        v-if="uiStore.showMinimap && flowsStore.activeNodes.length > 0"
        position="bottom-left"
        :pannable="true"
        :zoomable="true"
        :node-color="minimapColor"
      />

      <Panel
        v-if="flowsStore.activeNodes.length > 0"
        position="top-right"
        class="canvas-panel"
      >
        <div class="panel-info">
          <span>{{ plural(flowsStore.activeNodes.length, 'node') }}</span>
          <span>{{ plural(flowsStore.activeEdges.length, 'connection') }}</span>
        </div>
      </Panel>
    </VueFlow>

    <SnippetGhost
      v-if="placingSnippet"
      :name="placingSnippet.name"
      :outline="placementGhost"
      :pointer="placePointer"
    />

    <EmptyCanvas
      v-if="flowsStore.activeNodes.length === 0"
      @start="startFrom"
      @demo="openStarterFlow"
      @dragover="onDragOver"
      @drop="onDrop"
    />

    <CanvasMessage :message="message" />

    <NameDialog
      v-model:name="subflowNameModal.name"
      title="Name the subflow"
      label="Subflow name"
      action="Create"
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

/* Ports big enough for a finger, where that is the pointer. */
@media (pointer: coarse) {
  .flow-canvas {
    --node-port-size: 18px;
  }
}

/* Override Vue Flow styles */
.flow-canvas :deep(.vue-flow__background) {
  background: var(--canvas-background);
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
</style>
