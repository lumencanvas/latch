<script setup lang="ts">
import { computed, defineAsyncComponent, ref, onMounted, onUnmounted, watch, inject } from 'vue'
import { useUIStore } from '@/stores/ui'
import { useControlPanelStore, type ControlLayout, type ExposedControl } from '@/stores/controlPanel'
import { needsReflow, reflow, exposedControlSize, type LayoutItem } from '@/utils/controlPanelLayout'
import { CONTROL_TILE_TYPES, MONITOR_TILE_TYPES } from '@/utils/controlPanelTiles'
import ControlRenderer from '@/components/controls/ControlRenderer.vue'
import type { ControlDefinition, NodeDefinition } from '@/stores/nodes'
import ScenesBar from '@/components/presets/ScenesBar.vue'
import type { Node } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { Sliders, Settings, GripVertical, LayoutGrid, X } from '@lucide/vue'
import RotaryKnob from '@/components/controls/RotaryKnob.vue'
import EnvelopeEditor from '@/components/controls/EnvelopeEditor.vue'
import EQEditor from '@/components/controls/EQEditor.vue'
import WaveformEditor from '@/components/controls/WaveformEditor.vue'
import PianoKeyboard from '@/components/controls/PianoKeyboard.vue'
import GamepadDisplay from '@/components/controls/GamepadDisplay.vue'
import FaderTile from '@/components/controlPanel/FaderTile.vue'
import XYPadTile from '@/components/controlPanel/XYPadTile.vue'
import TriggerTile from '@/components/controlPanel/TriggerTile.vue'
import SynthTile from '@/components/controlPanel/SynthTile.vue'
import PanelAddMenu, { type AddMenuNode } from '@/components/controlPanel/PanelAddMenu.vue'
import PhoneRemote from '@/components/controlPanel/PhoneRemote.vue'
import { emptyControllerState, type ControllerState } from '@/services/input/controllerState'
import { useRouter } from 'vue-router'
import { showOutputFullscreen } from '@/services/output/fullscreen'
import { clearAfterAFrame } from '@/services/input/notePulse'
import { safeDynamicControls } from '@/services/security/flowTrust'
import { useTileLayout } from '@/composables/useTileLayout'
import { usePerformMode } from '@/composables/usePerformMode'
import { useScopeTiles } from '@/composables/useScopeTiles'
import { useOutputTiles } from '@/composables/useOutputTiles'

// Only a tile with a layout of its own needs it, and it brings the previews and file pickers along: a
// phone playing this panel (remote/) has neither.
const NodeView = defineAsyncComponent(() => import('@/components/controls/NodeView.vue'))
// The app's alone, and it brings MIDI along.
const MappedBadge = defineAsyncComponent(() => import('@/components/controlPanel/MappedBadge.vue'))

/**
 * `player`: the standalone player (roadmap decision 8′) shows this view without the editor: no
 * layout editing, no way back to an editor, and Escape only leaves fullscreen.
 */
const props = withDefaults(defineProps<{ player?: boolean }>(), { player: false })

const uiStore = useUIStore()
// Kiosk mode locks the panel like the standalone player: no layout editing, no way to the editor.
const player = computed(() => props.player || uiStore.kiosk)
const controlPanel = useControlPanelStore()
const flowsStore = useFlowsStore()
const nodesStore = useNodesStore()
const runtimeStore = useRuntimeStore()
// Play/Stop must drive the execution engine (App.vue provides it), not just the status flag:
// runtimeStore.start() alone showed LIVE at 0 fps with nothing running.
const executionControls = inject<{ start: () => unknown; stop: () => void }>('executionControls')
function play() {
  if (executionControls) void executionControls.start()
  else runtimeStore.start()
}
function stopPlayback() {
  if (executionControls) executionControls.stop()
  else runtimeStore.stop()
}

// Grid configuration - responsive
const MIN_CELL = 60
const containerRef = ref<HTMLElement | null>(null)
const containerWidth = ref(1200)

// Columns follow the container width. Min 4 (not 6): 6 × 60px = 360px is wider
// than a phone's content box, which forced a horizontal scroll.
const GRID_COLS = computed(() => Math.max(4, Math.floor(containerWidth.value / MIN_CELL)))
// The cells stretch to fill the width (at least 60 px): a 374 px phone panel is 6 cells of 62 px,
// not 6 of 60 and an empty strip. Layouts are in cells, so only the sizes change.
const cellSize = computed(() => Math.max(MIN_CELL, containerWidth.value / GRID_COLS.value))

// Control node types that should auto-appear: hand-built tiles below (utils/controlPanelTiles, which
// scenes read too). A node can instead declare `performance` on its definition (E4): it then appears
// automatically and renders with NodeView or generically, and leaves this list.
const controlNodeTypes = CONTROL_TILE_TYPES
const monitorNodeTypes = MONITOR_TILE_TYPES

// Screen-reader announcements for keyboard tile moves.
const liveAnnounce = ref('')

// Accent colors by control type
const accentColors: Record<string, string> = {
  slider: '#00d4aa',
  knob: '#ff6b35',
  'xy-pad': '#ec4899',
  trigger: '#ef4444',
  monitor: '#22c55e',
  oscilloscope: '#3b82f6',
  constant: '#888888',
  lfo: '#f59e0b',
  'envelope-visual': '#ff6b35',
  'parametric-eq': '#06b6d4',
  wavetable: '#22c55e',
  keyboard: '#22c55e',
  synth: '#f59e0b',
  'main-output': '#3b82f6',
  'gamepad-visual': '#1A9A7A',
  'exposed-control': '#a78bfa',
}

// O(1) node lookup — getControlValue is called many times per tile per render;
// the old `nodes.find` per call made a big panel O(n²) per frame.
const nodeById = computed(() => {
  const m = new Map<string, Node>()
  for (const n of flowsStore.activeFlow?.nodes ?? []) m.set(n.id, n)
  return m
})

interface TileSource {
  key: string
  node: Node
  nodeType: string
  label: string
  accentColor: string
  /** Set for a single control exposed from the Properties panel. */
  control?: ControlDefinition
  /** That control's entry (its own label). */
  exposed?: ExposedControl
  /** Set when the node declares `performance` (E4): its tile renders from the definition. */
  definition?: NodeDefinition
}

/** A declared tile's definition with its performance layout as the `ui` schema NodeView renders. */
function performanceDefinition(def: NodeDefinition): NodeDefinition {
  return { ...def, ui: def.performance?.ui }
}

/** Saved control values over the definition's defaults, for the declared tiles. */
function performanceValues(def: NodeDefinition, node: Node): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const c of def.controls) out[c.id] = node.data?.[c.id] ?? c.default
  return out
}

// Tile sources: whole control/monitor nodes, plus individual controls exposed
// from the Properties panel (the "Expose to Control Panel" toggle). Exposed
// controls were stored but never rendered here — the toggle did nothing.
const tileSources = computed<TileSource[]>(() => {
  const flow = flowsStore.activeFlow
  if (!flow) return []
  const out: TileSource[] = []
  for (const node of flow.nodes) {
    const nodeType = node.data?.nodeType as string
    const definition = nodesStore.getDefinition(nodeType)
    const performance = definition?.performance
    if (!performance && !controlNodeTypes.includes(nodeType) && !monitorNodeTypes.includes(nodeType)) continue
    out.push({
      key: node.id,
      node,
      nodeType,
      label: (node.data?.label as string) || definition?.name || nodeType,
      accentColor: accentColors[nodeType] || '#00d4aa',
      definition: performance ? definition : undefined,
    })
  }
  for (const exposed of controlPanel.exposedIn(flow.id)) {
    const node = nodeById.value.get(exposed.nodeId)
    if (!node) continue // belongs to another flow (or a deleted node)
    const nodeType = node.data?.nodeType as string
    const definition = nodesStore.getDefinition(nodeType)
    const dyn = safeDynamicControls<ControlDefinition>(nodeType, node.data?._dynamicControls)
    const control = definition?.controls.find(c => c.id === exposed.controlId) ?? dyn.find(c => c.id === exposed.controlId)
    // A code editor is never a tile, whatever a flow's saved panel lists (internal keys never
    // resolve: safeDynamicControls leaves them out).
    if (!control || control.type === 'code') continue
    const nodeLabel = (node.data?.label as string) || definition?.name || nodeType
    out.push({
      key: exposed.id,
      node,
      nodeType: 'exposed-control',
      label: `${nodeLabel} · ${exposed.label || control.label}`,
      accentColor: accentColors['exposed-control'],
      control,
      exposed,
    })
  }
  return out
})

// Tiles hidden from the panel (Edit Layout's ×): kept with their place, left off the grid.
const hiddenKeys = computed(() => {
  const flow = flowsStore.activeFlow
  return new Set(flow ? controlPanel.tilesIn(flow.id).filter(l => l.hidden).map(l => l.nodeId) : [])
})
const visibleSources = computed(() => tileSources.value.filter(t => !hiddenKeys.value.has(t.key)))

const layoutItems = computed<LayoutItem[]>(() => visibleSources.value.map(t => ({
  key: t.key,
  nodeType: t.nodeType,
  size: t.control ? exposedControlSize(t.control.type) : t.definition?.performance?.size,
})))

const tileKeys = computed(() => new Set(visibleSources.value.map(t => t.key)))

// Create layouts for new tiles OUTSIDE of any computed (the old code mutated
// the store + wrote localStorage from inside the `controlNodes` getter), packed
// against this panel's tiles only — other flows' entries no longer block slots.
// Gated on the first real measurement so new tiles are packed for the actual
// container width, not a guess (which made a fresh panel open "re-packed").
const measured = ref(false)
watch([layoutItems, GRID_COLS, measured], ([items, cols, ready]) => {
  if (ready) controlPanel.ensureControlLayouts(items, cols)
}, { immediate: true })

// This panel's saved layouts.
const savedLayouts = computed<ControlLayout[]>(() => {
  const flow = flowsStore.activeFlow
  return flow ? controlPanel.tilesIn(flow.id).filter(l => tileKeys.value.has(l.nodeId)) : []
})

// A panel authored on a wide screen is re-packed (transiently, never saved)
// when the grid is narrower than its layout — e.g. opened on a phone/tablet.
const isReflowed = computed(() => needsReflow(savedLayouts.value, GRID_COLS.value))
const displayLayouts = computed(() => {
  const list = isReflowed.value ? reflow(savedLayouts.value, GRID_COLS.value) : savedLayouts.value
  return new Map(list.map(l => [l.nodeId, l]))
})

// Editing the layout: edit mode, drag, resize, keyboard.
const { editMode, dragging, resizing, toggleEditMode, startDrag, startResize, onTileKeydown, getControlPosition, getControlSize } =
  useTileLayout({ cellSize, GRID_COLS, displayLayouts, isReflowed, tileKeys, liveAnnounce })

// Rendered tiles = sources joined with their (display) layout.
const controlNodes = computed(() => visibleSources.value.flatMap(t => {
  const layout = displayLayouts.value.get(t.key)
  return layout ? [{ ...t, layout }] : []
}))

// The room a tile's widget has: the tile less its 16px gap and 8px padding, and less the label row
// (14px and a 4px margin). Widgets drawn bigger than this squeezed the label to nothing (Keyboard,
// Envelope, EQ) or spilled out of the tile. `extraW`/`extraH`: what the widget adds around its
// drawing (a border, a row of fields or a legend).
const LABEL_ROW = 18
const WAVETABLE_EXTRA = 28 // its preset row
function boxW(layout: ControlLayout, extraW = 0): number {
  return Math.max(40, layout.w * cellSize.value - 32 - extraW)
}
function boxH(layout: ControlLayout, extraH = 0): number {
  return Math.max(24, layout.h * cellSize.value - 32 - LABEL_ROW - extraH)
}

// Calculate grid height based on content
const gridHeight = computed(() => {
  if (controlNodes.value.length === 0) return 400
  const maxY = Math.max(...controlNodes.value.map(c => c.layout.y + getControlSize(c.key, c.layout).h))
  return Math.max(400, (maxY + 2) * cellSize.value)
})

// Get control value
function getControlValue(nodeId: string, controlId: string, defaultVal: unknown = 0): unknown {
  const node = nodeById.value.get(nodeId)
  if (!node?.data) return defaultVal
  return node.data[controlId] ?? defaultVal
}

// Update control value
function updateControlValue(nodeId: string, controlId: string, value: unknown) {
  flowsStore.updateNodeData(nodeId, { [controlId]: value })
}

/** What a Knob at `v` (0–1) gives, across its own Min and Max. */
function knobOutput(nodeId: string, v: number): number {
  const min = getControlValue(nodeId, 'min', 0) as number
  const max = getControlValue(nodeId, 'max', 1) as number
  return min + v * (max - min)
}

// Get live output value
function getLiveValue(nodeId: string): string {
  const metrics = runtimeStore.nodeMetrics.get(nodeId)
  if (!metrics?.outputValues) return ''
  const value = metrics.outputValues['value'] ?? metrics.outputValues['result'] ?? metrics.outputValues['trigger']
  if (value === undefined || value === null) return ''
  if (typeof value === 'number') return value.toFixed(3)
  if (typeof value === 'boolean') return value ? '1' : '0'
  return String(value)
}

// Tiles that show their output in a corner while playing. Not the slider and monitors (their widget
// is the value), nor a single exposed control or a declared tile: there the node's output isn't the
// control's value (an exposed Seed showed the Noise node's output).
const OWN_VALUE_TILES = new Set(['slider', 'monitor', 'oscilloscope', 'main-output'])
function showsLiveValue(nodeType: string, control?: ControlDefinition, definition?: NodeDefinition): boolean {
  return !control && !definition && !OWN_VALUE_TILES.has(nodeType)
}

// Get monitor display value
function getMonitorValue(nodeId: string): string {
  const metrics = runtimeStore.nodeMetrics.get(nodeId)
  if (!metrics?.outputValues) return '—'
  const value = metrics.outputValues['display'] ?? metrics.outputValues['value']
  if (value === undefined || value === null) return '—'
  if (typeof value === 'number') return value.toFixed(4)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return String(value)
}

// Update node label (committed on change/blur — not per keystroke, which
// marked the flow dirty on every character)
function updateNodeLabel(nodeId: string, label: string) {
  const trimmed = label.trim()
  if (trimmed) flowsStore.updateNodeData(nodeId, { label: trimmed })
}

// Editing the panel from the panel: hide a tile (an exposed control is taken off), show it again,
// put any node's control on the panel, rename an exposed control.
function hideTile(t: { key: string; label: string; node: Node; control?: ControlDefinition }) {
  const flowId = flowsStore.activeFlow?.id
  if (!flowId) return
  if (t.control) {
    controlPanel.unexposeControl(t.node.id, t.control.id, flowId)
    liveAnnounce.value = `${t.label} taken off the panel. Add puts it back.`
  } else {
    controlPanel.setTileHidden(t.key, true, { flowId })
    liveAnnounce.value = `${t.label} hidden. Add shows it again.`
  }
}

function showTile(key: string) {
  const flowId = flowsStore.activeFlow?.id
  if (!flowId) return
  controlPanel.setTileHidden(key, false, { flowId, gridCols: GRID_COLS.value, visible: tileKeys.value })
  liveAnnounce.value = `${tileSources.value.find(t => t.key === key)?.label ?? 'Tile'} shown.`
}

function exposeFromPanel(nodeId: string, controlId: string, label: string) {
  const flowId = flowsStore.activeFlow?.id
  if (!flowId) return
  controlPanel.exposeControl(nodeId, controlId, label, { flowId })
  liveAnnounce.value = `${label} added to the panel.`
}

function renameExposed(exposed: ExposedControl, control: ControlDefinition, label: string) {
  const trimmed = label.trim()
  controlPanel.updateExposedControl(exposed.id, { label: trimmed || control.label }, flowsStore.activeFlow?.id)
}

const hiddenTiles = computed(() =>
  tileSources.value.filter(t => hiddenKeys.value.has(t.key)).map(t => ({ key: t.key, label: t.label })))

// The Add menu's controls: every node's, but a code editor (never a tile).
const addMenuNodes = computed<AddMenuNode[]>(() => {
  const flow = flowsStore.activeFlow
  if (!flow || !editMode.value) return []
  const exposed = new Set(controlPanel.exposedIn(flow.id).map(e => `${e.nodeId}:${e.controlId}`))
  return flow.nodes.flatMap((node) => {
    const nodeType = node.data?.nodeType as string
    const definition = nodesStore.getDefinition(nodeType)
    const dyn = safeDynamicControls<ControlDefinition>(nodeType, node.data?._dynamicControls)
    const seen = new Set<string>()
    const controls = [...(definition?.controls ?? []), ...dyn]
      .filter(c => c.type !== 'code' && !seen.has(c.id) && !!seen.add(c.id))
      .map(c => ({ id: c.id, label: c.label || c.id, exposed: exposed.has(`${node.id}:${c.id}`) }))
    if (!controls.length) return []
    return [{ nodeId: node.id, label: (node.data?.label as string) || definition?.name || nodeType, controls }]
  })
})

// View switching. (Setting the view mode alone didn't navigate: the views are routes.)
const router = props.player ? null : useRouter()
function goToEditor() {
  if (!router || player.value) return
  uiStore.setViewMode('editor')
  void router.push({ name: 'editor' })
}

// Perform mode (2.2): the output large beside the panel, fullscreen.
const { performId, performHintHidden } = usePerformMode({ player: () => player.value, goToEditor })
/** The app's header is above the panel (not in the player, kiosk or perform mode). */
const hasAppHeader = computed(() => !player.value && !performId.value)

const isRunning = computed(() => runtimeStore.isRunning)

// Oscilloscope and Main Output tiles.
const { registerScopeCanvas } = useScopeTiles()
const { registerOutputCanvas } = useOutputTiles()

// Keyboard note handlers
function handleKeyboardNoteOn(nodeId: string, note: number, velocity: number) {
  flowsStore.updateNodeData(nodeId, {
    note,
    velocity,
    gate: true,
    noteOn: true,
  })
  clearAfterAFrame(nodeId, () => flowsStore.updateNodeData(nodeId, { noteOn: false }))
}

function handleKeyboardNoteOff(nodeId: string, note: number) {
  // Get current note to check if it matches
  const currentNode = flowsStore.activeFlow?.nodes.find(n => n.id === nodeId)
  if (currentNode?.data?.note === note) {
    flowsStore.updateNodeData(nodeId, { gate: false })
  }
}

// Auto-layout function (this panel's tiles only, for the current width)
function autoLayoutAll() {
  controlPanel.autoLayoutAll(layoutItems.value.map(i => ({ id: i.key, nodeType: i.nodeType, size: i.size })), GRID_COLS.value)
}

// ResizeObserver to track container width
let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  // Drop layout entries / exposed controls whose node no longer exists in any
  // open flow (deleted nodes used to leave tiles in localStorage forever).
  controlPanel.cleanupExposedControls(flowsStore.flows.flatMap(f => f.nodes.map(n => n.id)))

  // Set up resize observer
  if (containerRef.value) {
    containerWidth.value = containerRef.value.clientWidth - 32 // Account for padding
    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        // contentRect already excludes the 16px padding — subtracting 32 again
        // (as before) under-counted the width, so the grid lost a column on the
        // first observer tick and a freshly-packed panel tipped into reflow.
        containerWidth.value = entry.contentRect.width
      }
    })
    resizeObserver.observe(containerRef.value)
  }
  measured.value = true
})

onUnmounted(() => {
  resizeObserver?.disconnect()
})
</script>

<template>
  <div
    class="control-panel-view"
    :class="{ perform: !!performId, kiosk: uiStore.kiosk && !!performId }"
  >
    <!-- Perform mode: the output, large, beside the panel -->
    <div
      v-if="performId"
      ref="performPaneRef"
      class="perform-output"
    >
      <canvas
        ref="performCanvasRef"
        class="perform-canvas"
        aria-label="Output"
      />
      <template v-if="uiStore.kiosk" />
      <p
        v-else-if="!player"
        class="perform-hint"
        :class="{ hidden: performHintHidden }"
        role="status"
      >
        Perform mode. Press Escape to return to the editor.
      </p>
      <button
        v-else
        class="perform-fullscreen"
        title="Fill the screen with the output (Escape leaves)"
        @click="showOutputFullscreen(performId)"
      >
        Fullscreen
      </button>
    </div>

    <!-- In the app, one bar: the app header above it has the flow's name, Play/Stop and the Editor
         tab, so the panel doesn't repeat them. The player (no app header) keeps a title and a footer;
         perform mode shows neither header. -->
    <header
      v-if="hasAppHeader"
      class="cp-toolbar"
    >
      <span
        v-if="isRunning"
        class="running-indicator"
        :title="`Running at ${runtimeStore.fps} frames a second`"
      >LIVE <span class="live-fps">{{ runtimeStore.fps }} fps</span></span>
      <ScenesBar
        class="cp-scenes"
        :player="false"
      />
      <div class="header-right">
        <span
          v-if="isReflowed"
          class="reflow-note"
          title="This layout was made on a wider screen"
        >Re-packed for this screen</span>
        <PhoneRemote v-if="!editMode" />
        <PanelAddMenu
          v-if="editMode"
          :hidden="hiddenTiles"
          :nodes="addMenuNodes"
          @show="showTile"
          @expose="exposeFromPanel"
        />
        <button
          v-if="editMode || isReflowed"
          class="auto-layout-btn"
          :title="isReflowed ? 'Re-pack and save the layout for this screen width' : 'Auto-arrange all controls'"
          @click="autoLayoutAll"
        >
          <LayoutGrid :size="16" />
          <span class="btn-text">Auto Layout</span>
        </button>
        <button
          class="edit-mode-btn"
          :class="{ active: editMode }"
          :aria-pressed="editMode"
          :title="isReflowed && !editMode ? 'This layout was made on a wider screen and is shown re-packed; editing saves the re-packed layout for this width' : 'Move and resize tiles (keyboard: focus a tile, arrows move, Shift+arrows resize)'"
          @click="toggleEditMode"
        >
          <Settings :size="16" />
          <span class="btn-text">{{ editMode ? 'Done' : 'Edit Layout' }}</span>
        </button>
      </div>
    </header>
    <header
      v-else-if="!performId"
      class="control-panel-header"
    >
      <div class="header-left">
        <h1>{{ flowsStore.activeFlow?.name ?? 'Control Panel' }}</h1>
        <span
          v-if="isRunning"
          class="running-indicator"
        >LIVE</span>
      </div>
    </header>

    <!-- Body: the grid and its status strip (the right column in perform mode) -->
    <div
      v-show="!(uiStore.kiosk && performId)"
      class="cp-body"
    >
      <!-- Scenes (2.3): save, recall and morph the exposed controls -->
      <ScenesBar
        v-if="!hasAppHeader && (!player || flowsStore.activeFlow?.scenes?.length)"
        :player="player"
      />
      <!-- Grid Area -->
      <main
        ref="containerRef"
        class="control-panel-content"
        :class="{ 'edit-mode': editMode }"
      >
        <div
          class="control-grid"
          :style="{
            '--grid-cols': GRID_COLS,
            '--cell-size': cellSize + 'px',
            minHeight: gridHeight + 'px'
          }"
        >
          <!-- Grid dots (subtle alignment reference) -->
          <div class="grid-dots" />

          <span
            class="sr-only"
            aria-live="polite"
          >{{ liveAnnounce }}</span>

          <!-- Control Items - Cardless floating controls. The node type is a `tile-` class: as a bare
               class it matched the widgets' own (.xy-pad, .exposed-control) and they styled the tile. -->
          <div
            v-for="{ key, node, nodeType, label, layout, accentColor, control, exposed, definition } in controlNodes"
            :key="key"
            class="control-item"
            :class="[`tile-${nodeType}`, {
              dragging: dragging?.nodeId === key,
              resizing: resizing?.nodeId === key,
              'edit-mode-item': editMode
            }]"
            :style="{
              left: (getControlPosition(key, layout).x * cellSize) + 'px',
              top: (getControlPosition(key, layout).y * cellSize) + 'px',
              width: (getControlSize(key, layout).w * cellSize - 16) + 'px',
              height: (getControlSize(key, layout).h * cellSize - 16) + 'px',
              '--accent-color': accentColor,
            }"
            role="group"
            :aria-label="editMode ? `${label} tile, column ${layout.x + 1}, row ${layout.y + 1}, ${layout.w} by ${layout.h}. Arrows move, Shift+arrows resize.` : label"
            :tabindex="editMode ? 0 : undefined"
            @pointerdown="editMode ? startDrag($event, key, layout) : undefined"
            @keydown="onTileKeydown($event, key, label, layout)"
          >
            <!-- Edit mode overlay for dragging -->
            <div
              v-if="editMode"
              class="edit-overlay"
              aria-hidden="true"
            >
              <GripVertical :size="20" />
              <span class="edit-hint">Drag to move</span>
            </div>
            <button
              v-if="editMode"
              type="button"
              class="tile-hide"
              :aria-label="control ? `Take ${label} off the panel` : `Hide ${label}`"
              :title="control ? 'Take off the panel (Add puts it back)' : 'Hide (Add shows it again)'"
              @pointerdown.stop
              @click="hideTile({ key, label, node, control })"
            >
              <X :size="12" />
            </button>

            <!-- Label -->
            <div
              class="control-label"
              @pointerdown.stop
            >
              <input
                v-if="editMode && !control"
                type="text"
                class="label-input"
                :value="label"
                :aria-label="`Rename ${label}`"
                @change="updateNodeLabel(node.id, ($event.target as HTMLInputElement).value)"
                @pointerdown.stop
              >
              <input
                v-else-if="editMode && control && exposed"
                type="text"
                class="label-input"
                :value="exposed.label || control.label"
                :placeholder="control.label"
                :aria-label="`Rename ${label}`"
                @change="renameExposed(exposed, control, ($event.target as HTMLInputElement).value)"
                @pointerdown.stop
              >
              <span
                v-else
                class="label-text"
                :title="label"
              >{{ label }}</span>
              <!-- What it's mapped to. Not in the player or on a phone: they have no mapping menu. -->
              <MappedBadge
                v-if="!player && !editMode"
                :node-id="node.id"
                :control-id="control?.id"
                :label="label"
              />
            </div>

            <!-- Control Widget -->
            <div
              class="control-widget"
              @pointerdown.stop
            >
              <!-- A single control exposed from the Properties panel -->
              <template v-if="control">
                <div
                  class="exposed-control"
                  data-theme="dark"
                  :data-bind-node="node.id"
                  :data-bind-control="control.id"
                >
                  <ControlRenderer
                    :control="control"
                    :model-value="getControlValue(node.id, control.id, control.default)"
                    context="panel"
                    @update="(v: unknown) => updateControlValue(node.id, control.id, v)"
                  />
                </div>
              </template>

              <!-- A node that declares its tile (E4): its performance ui, or each control generically -->
              <template v-else-if="definition">
                <div
                  class="performance-tile"
                  data-theme="dark"
                >
                  <NodeView
                    v-if="definition.performance?.ui"
                    :node-id="node.id"
                    :definition="performanceDefinition(definition)"
                    :values="performanceValues(definition, node)"
                    surface="panel"
                    @update="(id: string, v: unknown) => updateControlValue(node.id, id, v)"
                  />
                  <template v-else>
                    <ControlRenderer
                      v-for="c in definition.controls"
                      :key="c.id"
                      :data-bind-node="node.id"
                      :data-bind-control="c.id"
                      :control="c"
                      :model-value="getControlValue(node.id, c.id, c.default)"
                      context="panel"
                      @update="(v: unknown) => updateControlValue(node.id, c.id, v)"
                    />
                  </template>
                </div>
              </template>

              <!-- Slider as Fader -->
              <template v-else-if="nodeType === 'slider'">
                <!-- data-bind-*: right-click maps the tile's control to MIDI or a key (ControlBindMenu) -->
                <FaderTile
                  :data-bind-node="node.id"
                  data-bind-control="value"
                  :label="label"
                  :value="(getControlValue(node.id, 'value', 0.5) as number)"
                  :edit-mode="editMode"
                  @update="(v: number) => updateControlValue(node.id, 'value', v)"
                />
              </template>

              <!-- Knob node - uses RotaryKnob -->
              <template v-else-if="nodeType === 'knob'">
                <!-- Its value is 0–1, which the node maps to its Min and Max: turned as on the node,
                     read as what comes out. -->
                <RotaryKnob
                  :data-bind-node="node.id"
                  data-bind-control="value"
                  :model-value="(getControlValue(node.id, 'value', 0.5) as number)"
                  :min="0"
                  :max="1"
                  :step="0.01"
                  :value-format="(v: number) => knobOutput(node.id, v).toFixed(2)"
                  :accent-color="accentColor"
                  size="large"
                  @update:model-value="updateControlValue(node.id, 'value', $event)"
                />
              </template>

              <!-- Trigger -->
              <template v-else-if="nodeType === 'trigger'">
                <TriggerTile
                  :data-bind-node="node.id"
                  data-bind-control="value"
                  :label="label"
                  :value="getControlValue(node.id, 'value', false)"
                  :edit-mode="editMode"
                  @update="(on: boolean) => updateControlValue(node.id, 'value', on)"
                />
              </template>

              <!-- XY Pad -->
              <template v-else-if="nodeType === 'xy-pad'">
                <!-- The node reads normalizedX/normalizedY (the tile wrote x/y, which nothing read). -->
                <XYPadTile
                  :label="label"
                  :x="(getControlValue(node.id, 'normalizedX', 0.5) as number)"
                  :y="(getControlValue(node.id, 'normalizedY', 0.5) as number)"
                  :edit-mode="editMode"
                  :bind="{ node: node.id, x: 'normalizedX', y: 'normalizedY' }"
                  @update="(v: { x: number; y: number }) => flowsStore.updateNodeData(node.id, { normalizedX: v.x, normalizedY: v.y })"
                />
              </template>

              <!-- Visual Gamepad -->
              <template v-else-if="nodeType === 'gamepad-visual'">
                <GamepadDisplay
                  :display-state="(runtimeStore.nodeMetrics.get(node.id)?.outputValues?.state as ControllerState) ?? (getControlValue(node.id, 'interactive', emptyControllerState()) as ControllerState)"
                  :interactive-state="(getControlValue(node.id, 'interactive', emptyControllerState()) as ControllerState)"
                  @update:interactive-state="(v) => updateControlValue(node.id, 'interactive', v)"
                />
              </template>

              <!-- Constant -->
              <!-- LFO -->
              <template v-else-if="nodeType === 'lfo'">
                <div class="lfo-controls">
                  <RotaryKnob
                    :data-bind-node="node.id"
                    data-bind-control="frequency"
                    :model-value="(getControlValue(node.id, 'frequency', 1) as number)"
                    :min="0.01"
                    :max="10"
                    :step="0.01"
                    label="FREQ"
                    :accent-color="accentColor"
                    size="small"
                    :value-format="(v: number) => v.toFixed(1) + 'Hz'"
                    @update:model-value="updateControlValue(node.id, 'frequency', $event)"
                  />
                  <RotaryKnob
                    :data-bind-node="node.id"
                    data-bind-control="amplitude"
                    :model-value="(getControlValue(node.id, 'amplitude', 1) as number)"
                    :min="0"
                    :max="2"
                    :step="0.01"
                    label="AMP"
                    :accent-color="accentColor"
                    size="small"
                    @update:model-value="updateControlValue(node.id, 'amplitude', $event)"
                  />
                </div>
              </template>

              <!-- Envelope Visual -->
              <template v-else-if="nodeType === 'envelope-visual'">
                <EnvelopeEditor
                  :model-value="{
                    attack: (getControlValue(node.id, 'attack', 0.01) as number),
                    decay: (getControlValue(node.id, 'decay', 0.1) as number),
                    sustain: (getControlValue(node.id, 'sustain', 0.5) as number),
                    release: (getControlValue(node.id, 'release', 0.3) as number),
                  }"
                  :accent-color="accentColor"
                  :width="boxW(layout)"
                  :height="boxH(layout, 22)"
                  @update:model-value="(val) => {
                    updateControlValue(node.id, 'attack', val.attack)
                    updateControlValue(node.id, 'decay', val.decay)
                    updateControlValue(node.id, 'sustain', val.sustain)
                    updateControlValue(node.id, 'release', val.release)
                  }"
                />
              </template>

              <!-- Parametric EQ -->
              <template v-else-if="nodeType === 'parametric-eq'">
                <EQEditor
                  :model-value="{
                    bands: [
                      { frequency: (getControlValue(node.id, 'freq1', 200) as number), gain: (getControlValue(node.id, 'gain1', 0) as number), q: (getControlValue(node.id, 'q1', 1) as number) },
                      { frequency: (getControlValue(node.id, 'freq2', 1000) as number), gain: (getControlValue(node.id, 'gain2', 0) as number), q: (getControlValue(node.id, 'q2', 1) as number) },
                      { frequency: (getControlValue(node.id, 'freq3', 5000) as number), gain: (getControlValue(node.id, 'gain3', 0) as number), q: (getControlValue(node.id, 'q3', 1) as number) },
                    ]
                  }"
                  :accent-color="accentColor"
                  :width="boxW(layout)"
                  :height="boxH(layout, 16)"
                  @update:model-value="(val) => {
                    updateControlValue(node.id, 'freq1', val.bands[0].frequency)
                    updateControlValue(node.id, 'gain1', val.bands[0].gain)
                    updateControlValue(node.id, 'q1', val.bands[0].q)
                    updateControlValue(node.id, 'freq2', val.bands[1].frequency)
                    updateControlValue(node.id, 'gain2', val.bands[1].gain)
                    updateControlValue(node.id, 'q2', val.bands[1].q)
                    updateControlValue(node.id, 'freq3', val.bands[2].frequency)
                    updateControlValue(node.id, 'gain3', val.bands[2].gain)
                    updateControlValue(node.id, 'q3', val.bands[2].q)
                  }"
                />
              </template>

              <!-- Wavetable -->
              <template v-else-if="nodeType === 'wavetable'">
                <WaveformEditor
                  :model-value="{
                    samples: (getControlValue(node.id, 'waveform', []) as number[]).length > 0
                      ? (getControlValue(node.id, 'waveform', []) as number[])
                      : Array.from({ length: 64 }, (_, i) => Math.sin((i / 64) * Math.PI * 2)),
                    preset: (getControlValue(node.id, 'preset', 'sine') as 'sine' | 'square' | 'sawtooth' | 'triangle' | 'custom'),
                  }"
                  :accent-color="accentColor"
                  :width="boxW(layout)"
                  :height="boxH(layout, WAVETABLE_EXTRA)"
                  @update:model-value="(val) => {
                    updateControlValue(node.id, 'waveform', val.samples)
                    updateControlValue(node.id, 'preset', val.preset)
                  }"
                />
              </template>

              <!-- Monitor -->
              <template v-else-if="nodeType === 'monitor'">
                <div class="monitor-display">
                  {{ getMonitorValue(node.id) }}
                </div>
              </template>

              <!-- Oscilloscope -->
              <template v-else-if="nodeType === 'oscilloscope'">
                <canvas
                  :ref="(el) => registerScopeCanvas(node.id, el as HTMLCanvasElement)"
                  class="scope-canvas"
                  :width="boxW(layout, 2)"
                  :height="boxH(layout, 2)"
                />
              </template>

              <!-- Main Output -->
              <template v-else-if="nodeType === 'main-output'">
                <canvas
                  :ref="(el) => registerOutputCanvas(node.id, el as HTMLCanvasElement)"
                  class="output-canvas"
                  :width="boxW(layout, 4)"
                  :height="boxH(layout, 4)"
                />
              </template>

              <!-- Keyboard -->
              <template v-else-if="nodeType === 'keyboard'">
                <PianoKeyboard
                  :num-keys="parseInt(getControlValue(node.id, 'numKeys', '25') as string)"
                  :start-octave="getControlValue(node.id, 'startOctave', 3) as number"
                  :octave-shift="getControlValue(node.id, 'octaveShift', 0) as number"
                  :include-black-keys="getControlValue(node.id, 'includeBlackKeys', true) as boolean"
                  :velocity-sensitive="getControlValue(node.id, 'velocitySensitive', true) as boolean"
                  :width="boxW(layout, 12)"
                  :height="boxH(layout)"
                  dark-mode
                  @note-on="(note, vel) => handleKeyboardNoteOn(node.id, note, vel)"
                  @note-off="(note) => handleKeyboardNoteOff(node.id, note)"
                />
              </template>

              <!-- Synth: its sounds, knobs and ranges come from the node -->
              <template v-else-if="nodeType === 'synth'">
                <SynthTile
                  :node-id="node.id"
                  :data="node.data ?? {}"
                  :controls="nodesStore.getDefinition('synth')?.controls ?? []"
                  @update="(id: string, v: unknown) => updateControlValue(node.id, id, v)"
                />
              </template>
            </div>

            <!-- Live output, in the label row's corner: in the flow it pushed every tile's widget up
                 on Play, and it showed as an empty chip on tiles with no single output value. -->
            <div
              v-if="isRunning && !editMode && showsLiveValue(nodeType, control, definition) && getLiveValue(node.id) !== ''"
              class="live-value"
              :title="`Output: ${getLiveValue(node.id)}`"
            >
              {{ getLiveValue(node.id) }}
            </div>

            <!-- Resize Handle (edit mode) -->
            <div
              v-if="editMode"
              class="resize-handle"
              aria-hidden="true"
              @pointerdown.stop="startResize($event, key, layout)"
            />
          </div>
        </div>

        <!-- Empty State -->
        <div
          v-if="controlNodes.length === 0"
          class="empty-state"
        >
          <Sliders
            :size="48"
            class="empty-icon"
          />
          <h2>{{ hiddenTiles.length ? 'Every tile is hidden' : 'No Controls in Flow' }}</h2>
          <p v-if="hiddenTiles.length && !player">
            Edit Layout, then Add, shows them again.
          </p>
          <template v-else-if="!player">
            <p>Control and monitor nodes appear here automatically. Add any of these in the editor:</p>
            <ul>
              <li>Slider, Knob, Trigger, XY Pad, LFO</li>
              <li>Keyboard, Synth, Wavetable, Envelope</li>
              <li>Monitor, Oscilloscope, Main Output</li>
            </ul>
            <p>Or expose any single control from a node's Properties panel (the crosshair button).</p>
            <button
              class="back-btn"
              @click="goToEditor"
            >
              Go to Editor
            </button>
          </template>
        </div>
      </main>

      <!-- Footer (not in kiosk mode: a visitor can't stop the piece) -->
      <footer
        v-if="!uiStore.kiosk && !hasAppHeader"
        class="control-panel-footer"
      >
        <div class="playback-controls">
          <button
            v-if="!isRunning"
            class="play-btn"
            @click="play"
          >
            PLAY
          </button>
          <button
            v-else
            class="stop-btn"
            @click="stopPlayback"
          >
            STOP
          </button>
          <span class="fps-display">{{ runtimeStore.fps }} FPS</span>
        </div>
        <div class="flow-info">
          <span>{{ controlNodes.length }} controls</span>
          <span
            v-if="isReflowed"
            class="reflow-note"
          > · re-packed for this screen</span>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.control-panel-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: #0a0a0a;
  color: #e5e5e5;
}

/* Perform mode: output left, controls in a column on the right. */
.control-panel-view.perform {
  flex-direction: row;
}

.cp-body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.control-panel-view.perform .cp-body {
  flex: 0 0 clamp(320px, 30vw, 560px);
  border-left: 1px solid #1f1f1f;
}

.control-panel-view.kiosk {
  cursor: none;
}

.perform-output {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #000;
}

.perform-canvas {
  display: block;
  touch-action: none;
}

.perform-hint {
  position: absolute;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  margin: 0;
  padding: 6px 12px;
  border-radius: 4px;
  font-size: 13px;
  color: #ddd;
  background: rgba(0, 0, 0, 0.7);
  transition: opacity 0.6s;
  pointer-events: none;
}

.perform-hint.hidden {
  opacity: 0;
}

.perform-fullscreen {
  position: absolute;
  top: 12px;
  right: 12px;
  padding: 6px 12px;
  border: 1px solid #444;
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
  color: #ddd;
  background: rgba(0, 0, 0, 0.6);
  cursor: pointer;
  opacity: 0.6;
  transition: opacity 0.2s;
}

.perform-fullscreen:hover,
.perform-fullscreen:focus-visible {
  opacity: 1;
}

/* Header */
.control-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  background: #111;
  border-bottom: 1px solid #222;
  flex-shrink: 0;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.header-left h1 {
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 14px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin: 0;
  color: #888;
}

.running-indicator {
  background: #22c55e;
  color: #000;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 9px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 2px;
  animation: pulse 1.5s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.6; }
}

.header-right {
  display: flex;
  gap: 8px;
}

/* The app's one bar: LIVE, the scenes, the layout buttons; it wraps on a phone. */
.cp-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding: 6px 12px;
  background: #111;
  border-bottom: 1px solid #222;
  flex-shrink: 0;
}

.cp-toolbar .cp-scenes {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  border-bottom: none;
}

.cp-toolbar .header-right {
  margin-left: auto;
  align-items: center;
}

.live-fps {
  font-weight: 400;
  opacity: 0.75;
}

.cp-toolbar .reflow-note {
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 10px;
  white-space: nowrap;
}

.cp-toolbar .edit-mode-btn,
.cp-toolbar .auto-layout-btn {
  white-space: nowrap;
}

/* A phone: the layout buttons are icons (their names stay for screen readers), so the bar is the
   scenes and one short row. */
@media (max-width: 520px) {
  .cp-toolbar :deep(.btn-text) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .cp-toolbar .edit-mode-btn,
  .cp-toolbar .auto-layout-btn,
  .cp-toolbar :deep(.add-btn) {
    padding: 6px 8px;
  }

  .cp-toolbar .edit-mode-btn.active :deep(.btn-text) {
    position: static;
    width: auto;
    height: auto;
    clip-path: none;
  }
}

.edit-mode-btn,
.back-btn,
.auto-layout-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  border: 1px solid #333;
  background: #1a1a1a;
  color: #888;
  cursor: pointer;
  transition: all 0.15s;
}

.edit-mode-btn:hover,
.back-btn:hover,
.auto-layout-btn:hover {
  background: #222;
  color: #aaa;
  border-color: #444;
}

.auto-layout-btn {
  border-color: #22c55e;
  color: #22c55e;
}

.auto-layout-btn:hover {
  background: rgba(34, 197, 94, 0.1);
  border-color: #22c55e;
  color: #22c55e;
}

.edit-mode-btn.active {
  background: #3b82f6;
  border-color: #3b82f6;
  color: #fff;
}

/* Grid Content */
.control-panel-content {
  flex: 1;
  overflow: auto;
  padding: 16px;
}

.control-grid {
  position: relative;
  width: 100%;
  min-height: 100%;
}

/* Grid dots - subtle alignment reference */
.grid-dots {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(circle, #1a1a1a 1px, transparent 1px);
  background-size: var(--cell-size) var(--cell-size);
  pointer-events: none;
}

.edit-mode .grid-dots {
  background-image: radial-gradient(circle, #333 1px, transparent 1px);
}

/* Control Items - Cardless floating controls */
.control-item {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px;
  transition: transform 0.1s ease-out, box-shadow 0.15s;
  border-radius: 4px;
}

.control-item.dragging {
  z-index: 100;
  transform: scale(1.02);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
}

.control-item.resizing {
  z-index: 100;
}

/* Edit mode - whole item is draggable */
.control-item.edit-mode-item {
  cursor: grab;
  border: 1px dashed #444;
  background: rgba(59, 130, 246, 0.05);
}

.control-item.edit-mode-item:hover {
  border-color: #666;
  background: rgba(59, 130, 246, 0.1);
}

.control-item.edit-mode-item.dragging {
  cursor: grabbing;
  border-color: #3b82f6;
}

/* Edit overlay */
.edit-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.7);
  border-radius: 4px;
  z-index: 10;
  color: #888;
  cursor: grab;
}

.edit-overlay:active {
  cursor: grabbing;
}

/* The name can be typed in: its field is over the overlay, and the row around it still drags the tile. */
.edit-mode-item .control-label {
  z-index: 11;
  pointer-events: none;
}

.edit-mode-item .label-input {
  pointer-events: auto;
}

.edit-hint {
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 9px;
  text-transform: uppercase;
  margin-top: 4px;
}

/* Control Label */
.control-label {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex-shrink: 0; /* a tall widget used to squeeze it to nothing */
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 9px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666;
  margin-bottom: 4px;
  text-align: center;
  z-index: 1;
  max-width: 100%;
  white-space: nowrap;
}

.label-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.label-input {
  background: #1a1a1a;
  border: 1px solid #333;
  padding: 2px 6px;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 9px;
  text-transform: uppercase;
  color: #aaa;
  text-align: center;
  width: 100%;
  max-width: 120px;
}

/* Control Widget */
.control-widget {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  z-index: 1;
}

/* LFO Controls */
.lfo-controls {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  justify-content: center;
}

/* Monitor */
.monitor-display {
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 24px;
  font-weight: 500;
  color: var(--accent-color, #22c55e);
  text-align: center;
  background: #050505;
  padding: 12px 16px;
  border: 1px solid #222;
  border-radius: 4px;
  min-width: 120px;
}

/* Oscilloscope Canvas */
.scope-canvas {
  border: 1px solid #333;
  border-radius: 4px;
  background: #0a0a0a;
  max-width: 100%;
}

/* Main Output Canvas */
.output-canvas {
  border: 2px solid var(--accent-color, #3b82f6);
  border-radius: 4px;
  background: #000;
  max-width: 100%;
  box-shadow: 0 0 10px rgba(59, 130, 246, 0.3);
}

/* Live value indicator */
.live-value {
  position: absolute;
  top: 6px;
  right: 8px;
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 9px;
  line-height: 14px;
  color: var(--accent-color, #3b82f6);
  background: rgba(10, 10, 10, 0.85);
  padding: 0 4px;
  border-radius: 2px;
  z-index: 2;
  pointer-events: none;
}

/* Touch: pointer drags must not scroll/zoom the page (the fader and XY pad say so themselves). */
.control-item.edit-mode-item,
.resize-handle {
  touch-action: none;
}

.control-item:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}

/* Exposed single control (ControlRenderer, panel context, dark tokens) */
.exposed-control {
  width: 100%;
  padding: 4px 2px;
  background: transparent;
}

/* A node's declared tile (E4): its controls stacked */
.performance-tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 4px 2px;
}

.reflow-note {
  color: #f59e0b;
}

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

/* Edit Layout's × (hide a tile, or take an exposed control off) */
.tile-hide {
  position: absolute;
  top: 4px;
  right: 4px;
  z-index: 21;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  color: #ccc;
  background: #1f1f1f;
  border: 1px solid #444;
  border-radius: 50%;
  cursor: pointer;
}

.tile-hide:hover {
  color: #fff;
  background: #7f1d1d;
  border-color: #ef4444;
}

.tile-hide:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 1px;
}

/* Resize Handle */
.resize-handle {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 16px;
  height: 16px;
  cursor: se-resize;
  opacity: 0.6;
  background: linear-gradient(135deg, transparent 50%, #3b82f6 50%);
  transition: opacity 0.15s;
  z-index: 20;
}

.resize-handle:hover {
  opacity: 1;
}

/* Empty State */
.empty-state {
  text-align: center;
  padding: 48px;
  color: #666;
}

.empty-icon {
  margin-bottom: 16px;
  opacity: 0.3;
}

.empty-state h2 {
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 14px;
  text-transform: uppercase;
  color: #888;
  margin-bottom: 8px;
}

.empty-state ul {
  list-style: none;
  padding: 0;
  margin: 16px 0;
}

.empty-state li {
  padding: 4px 0;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 11px;
}

/* Footer */
.control-panel-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 16px;
  background: #111;
  border-top: 1px solid #222;
  flex-shrink: 0;
}

.playback-controls {
  display: flex;
  align-items: center;
  gap: 12px;
}

.play-btn,
.stop-btn {
  padding: 8px 20px;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  border: none;
  cursor: pointer;
  transition: all 0.15s;
}

.play-btn {
  background: #22c55e;
  color: #000;
}

.play-btn:hover {
  background: #16a34a;
}

.stop-btn {
  background: #ef4444;
  color: #fff;
}

.stop-btn:hover {
  background: #dc2626;
}

.fps-display {
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 10px;
  color: #666;
}

.flow-info {
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 10px;
  color: #666;
}

/* Responsive adjustments */
@media (max-width: 768px) {
  .control-panel-header {
    flex-wrap: wrap;
    gap: 8px;
  }

  .header-left h1 {
    font-size: 12px;
  }

  .edit-mode-btn,
  .auto-layout-btn {
    font-size: 10px;
    padding: 4px 8px;
  }
}
</style>
