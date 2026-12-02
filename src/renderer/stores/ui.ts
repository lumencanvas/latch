import { defineStore } from 'pinia'
import {
  type ControlLayout,
  type LayoutItem,
  collides as layoutCollides,
  findFirstValidPosition as layoutFirstFit,
  findNearestFreePosition,
  defaultSize,
  typePriority,
  placeItem,
  autoLayout,
  clampRect,
  tileNodeId,
} from '@/utils/controlPanelLayout'
import { useFlowsStore } from './flows'

export type Theme = 'light' | 'dark' | 'system'
export type ViewMode = 'editor' | 'controlPanel'

export type NotificationLevel = 'info' | 'success' | 'warning' | 'error'

/** A transient, user-facing toast message. */
export interface AppNotification {
  id: number
  level: NotificationLevel
  message: string
}

/** Target for "pair-from-node": bind a paired device to an existing node's `deviceId`. */
export interface BluetoothPairTarget {
  nodeId: string
  /** The node's type (e.g. 'muse-eeg') — lets the panel pre-focus the matching device profile. */
  nodeType?: string
  /** Human label for the panel copy (e.g. 'Muse EEG'). */
  label?: string
}

let notificationSeq = 0

/** Every node id across all open flows (exposed controls / tiles are global). */
function allFlowNodeIds(): string[] {
  try {
    return useFlowsStore().flows.flatMap(f => f.nodes.map(n => n.id))
  } catch {
    return [] // no active pinia (isolated tests) — fall back to the caller's ids
  }
}

// LocalStorage keys
// Exposed controls and tile layouts used to live here, global to the browser; since E4 they are
// saved in each flow (FlowState.controlPanel). These keys are only read once, to import them.
const STORAGE_KEY_EXPOSED_CONTROLS = 'clasp-exposed-controls'
const STORAGE_KEY_CONTROL_GROUPS = 'clasp-control-groups'
const STORAGE_KEY_CONTROL_LAYOUT = 'latch-control-layout'
/** Set once the old localStorage panel entries have been imported into flows (E4). */
const STORAGE_KEY_CONTROL_PANEL_IN_FLOWS = 'latch-control-panel-in-flows'

// Grid packing (priorities, default sizes, collision, reflow) is pure and lives
// in utils/controlPanelLayout.ts; this store only owns state + persistence.
export type { ControlLayout } from '@/utils/controlPanelLayout'

// Helper to load from localStorage
function loadFromStorage<T>(key: string, defaultValue: T): T {
  try {
    const stored = localStorage.getItem(key)
    if (stored) {
      return JSON.parse(stored) as T
    }
  } catch (e) {
    console.warn(`Failed to load ${key} from localStorage:`, e)
  }
  return defaultValue
}

// Helper to save to localStorage
function saveToStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (e) {
    console.warn(`Failed to save ${key} to localStorage:`, e)
  }
}

/**
 * Exposed control for the control panel
 */
export interface ExposedControl {
  id: string // Unique ID for this exposed control
  nodeId: string // ID of the node containing the control
  controlId: string // ID of the control within the node
  label: string // Display label (can be customized)
  group: string // Group name for organizing controls
  order: number // Sort order within group
  size: 'small' | 'medium' | 'large' // Control size in the panel
}

/**
 * Control panel group
 */
export interface ControlPanelGroup {
  id: string
  name: string
  order: number
  collapsed: boolean
  color?: string
}

interface UIState {
  // Left sidebar (node palette)
  sidebarOpen: boolean
  /** Which sidebar panel is showing. */
  sidebarTab: 'nodes' | 'flows' | 'assets' | 'connections' | 'mappings'
  sidebarWidth: number

  // Right panel (properties)
  propertiesPanelOpen: boolean
  propertiesPanelWidth: number

  // Responsive: true on phone/tablet-class viewports (panels become overlays)
  isMobile: boolean

  // Tap-to-add: the palette queues node types; the editor drains the queue and
  // places each at the canvas center (the palette is outside the Vue Flow tree,
  // so it can't project itself). A queue (vs a single value) so multiple requests
  // in one tick aren't coalesced/lost.
  pendingNodeAdds: Array<string | { nodeType: string; data: Record<string, unknown> }>
  /** Nodes dragged from the sidebar and released over the canvas, at their client point. */
  pendingNodeDrops: { nodeType: string; clientX: number; clientY: number; data?: Record<string, unknown> }[]
  nodeAddNonce: number

  // Shader editor modal
  shaderEditorOpen: boolean
  shaderEditorNodeId: string | null

  // Code editor modal (for Function nodes)
  codeEditorOpen: boolean
  codeEditorNodeId: string | null

  // AI model manager modal
  aiModelManagerOpen: boolean

  // Node explorer modal
  nodeExplorerOpen: boolean
  /** Tab the explorer opens on (applied after its reset-on-open). */
  nodeExplorerTab: 'nodes' | 'snippets'
  /** Example flow being placed: its outline follows the cursor until a click drops it (null = none). */
  placingSnippetId: string | null
  /** Example flow to open in a new tab (nonce re-fires the same id). */
  openSnippetRequest: { id: string; nonce: number } | null
  /** A "Start here" example's steps, shown beside the flow it went into until closed (decision 14). */
  snippetSteps: { flowId: string; name: string; steps: string[] } | null
  /** Ask the editor to select a node and pan to it (nonce re-fires the same id). */
  focusNodeRequest: { id: string; nonce: number } | null

  // Add Bluetooth Device modal
  bluetoothDeviceManagerOpen: boolean
  // When set, the panel pairs a device and binds it to THIS existing node's `deviceId`
  // (instead of dropping a new node). Cleared on close.
  bluetoothPairTarget: BluetoothPairTarget | null

  // Help / keyboard-shortcuts modal
  helpOpen: boolean

  // Canvas state
  zoom: number
  pan: { x: number; y: number }

  // Selection
  selectedNodes: string[]
  hoveredNode: string | null
  inspectedNode: string | null
  /** The Performance view's "On nodes": each slow node shows its time per frame. */
  showNodeTimings: boolean
  // Keyboard navigation cursor on the canvas (roved by arrow keys; distinct
  // from selection — a node can be under the cursor without being selected).
  canvasCursor: string | null
  // In-progress keyboard wire (Theme F inc 3). Drives the source/target handle
  // glow in BaseNode; the full state machine lives in EditorView.
  wireDraft: {
    sourceId: string
    sourceHandle: string
    targetId: string | null
    targetHandle: string | null
  } | null

  // Preferences
  theme: Theme
  showMinimap: boolean
  showGrid: boolean
  snapToGrid: boolean
  gridSize: number
  /** On-wire debugging: show each output port's live value on the canvas. */
  showPortValues: boolean

  // View mode
  viewMode: ViewMode
  /** Perform mode (2.2): the Main Output shown large beside the Control Panel, fullscreen. Not saved. */
  performOutputId: string | null

  // Control panel
  exposedControls: ExposedControl[]
  controlPanelGroups: ControlPanelGroup[]
  controlPanelEditMode: boolean
  controlPanelLayout: ControlLayout[] // Positions/sizes for control nodes
  controlPanelGridSize: number // Grid cell size in pixels

  // Transient toast notifications
  notifications: AppNotification[]
}

export const useUIStore = defineStore('ui', {
  state: (): UIState => ({
    // Left sidebar
    sidebarOpen: true,
    sidebarTab: 'nodes',
    sidebarWidth: 240,

    // Right properties panel
    propertiesPanelOpen: true,
    propertiesPanelWidth: 320,

    // Responsive (set by App.vue from a matchMedia listener)
    isMobile: false,

    // Tap-to-add queue (consumed by the editor view)
    pendingNodeAdds: [],
    pendingNodeDrops: [],
    nodeAddNonce: 0,

    // Shader editor modal
    shaderEditorOpen: false,
    shaderEditorNodeId: null,

    // Code editor modal (for Function nodes)
    codeEditorOpen: false,
    codeEditorNodeId: null as string | null,

    // AI model manager modal
    aiModelManagerOpen: false,

    // Node explorer modal
    nodeExplorerOpen: false,
    nodeExplorerTab: 'nodes',
    placingSnippetId: null,
    openSnippetRequest: null,
    snippetSteps: null,
    focusNodeRequest: null,

    // Add Bluetooth Device modal
    bluetoothDeviceManagerOpen: false,
    bluetoothPairTarget: null,

    // Help / keyboard-shortcuts modal
    helpOpen: false,

    // Canvas
    zoom: 1,
    pan: { x: 0, y: 0 },

    // Selection
    selectedNodes: [],
    hoveredNode: null,
    inspectedNode: null,
    showNodeTimings: false,
    canvasCursor: null,
    wireDraft: null,

    // Preferences
    theme: 'light',
    showMinimap: true,
    showGrid: true,
    snapToGrid: true,
    showPortValues: false,
    gridSize: 20,

    // View mode
    viewMode: 'editor',
    performOutputId: null,

    // Control panel - load from localStorage for persistence
    // The working set across all flows; each flow saves its own share (persistControlPanel).
    exposedControls: [],
    controlPanelGroups: loadFromStorage<ControlPanelGroup[]>(STORAGE_KEY_CONTROL_GROUPS, [
      { id: 'default', name: 'Controls', order: 0, collapsed: false },
    ]),
    controlPanelEditMode: false,
    controlPanelLayout: [],
    controlPanelGridSize: 20, // 20px grid cells

    // Notifications
    notifications: [],
  }),

  getters: {
    hasSelection: (state) => state.selectedNodes.length > 0,
    selectionCount: (state) => state.selectedNodes.length,
    effectiveTheme: (state): 'light' | 'dark' => {
      if (state.theme === 'system') {
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
      }
      return state.theme
    },
  },

  actions: {
    // Responsive: entering mobile collapses both panels so the canvas gets the
    // full viewport (on mobile they re-open as overlays, not fixed columns).
    setIsMobile(value: boolean) {
      if (value && !this.isMobile) {
        this.sidebarOpen = false
        this.propertiesPanelOpen = false
      }
      this.isMobile = value
    },

    // Tap-to-add: ask the editor to drop a node at the canvas center. Works on
    // touch (where the palette's HTML5 drag-and-drop doesn't) and as click-to-add
    // on desktop. On mobile, close the overlay palette so the new node is visible.
    /** `data` starts the node with settings (a Subflow node with its subflow chosen). */
    requestNodeAdd(nodeType: string, data?: Record<string, unknown>) {
      this.pendingNodeAdds.push(data ? { nodeType, data } : nodeType)
      this.nodeAddNonce++
      if (this.isMobile) this.sidebarOpen = false
    },

    /** Add a node where a sidebar drag was released (client coordinates). */
    /** Start placing an example flow on the canvas (the editor shows it under the cursor). */
    beginSnippetPlacement(id: string) {
      this.placingSnippetId = id
    },
    cancelSnippetPlacement() {
      this.placingSnippetId = null
    },
    /** Show a sidebar panel (opening the sidebar if it is collapsed). */
    openSidebarTab(tab: 'nodes' | 'flows' | 'assets' | 'connections' | 'mappings') {
      this.sidebarTab = tab
      this.sidebarOpen = true
    },
    /** Select a node and pan the canvas to it. */
    requestFocusNode(id: string) {
      this.focusNodeRequest = { id, nonce: (this.focusNodeRequest?.nonce ?? 0) + 1 }
    },
    /** Show an example's steps beside flow `flowId` (nothing when it has none). */
    showSnippetSteps(flowId: string | null, snippet: { name: string; steps?: string[] }) {
      this.snippetSteps = flowId && snippet.steps?.length ? { flowId, name: snippet.name, steps: [...snippet.steps] } : null
    },
    dismissSnippetSteps() {
      this.snippetSteps = null
    },
    /** Open an example flow as a new flow tab. */
    requestOpenSnippet(id: string) {
      this.openSnippetRequest = { id, nonce: (this.openSnippetRequest?.nonce ?? 0) + 1 }
    },
    requestNodeDrop(nodeType: string, clientX: number, clientY: number, data?: Record<string, unknown>) {
      this.pendingNodeDrops.push({ nodeType, clientX, clientY, ...(data ? { data } : {}) })
      this.nodeAddNonce++
    },

    // Left sidebar
    toggleSidebar() {
      this.sidebarOpen = !this.sidebarOpen
    },

    setSidebarWidth(width: number) {
      this.sidebarWidth = Math.max(180, Math.min(400, width))
    },

    // Right properties panel
    togglePropertiesPanel() {
      this.propertiesPanelOpen = !this.propertiesPanelOpen
    },

    openPropertiesPanel() {
      this.propertiesPanelOpen = true
    },

    closePropertiesPanel() {
      this.propertiesPanelOpen = false
    },

    setPropertiesPanelWidth(width: number) {
      this.propertiesPanelWidth = Math.max(280, Math.min(600, width))
    },

    // Shader editor modal
    openShaderEditor(nodeId: string) {
      this.shaderEditorNodeId = nodeId
      this.shaderEditorOpen = true
    },

    closeShaderEditor() {
      this.shaderEditorOpen = false
      this.shaderEditorNodeId = null
    },

    // Code editor modal
    openCodeEditor(nodeId: string) {
      this.codeEditorNodeId = nodeId
      this.codeEditorOpen = true
    },

    closeCodeEditor() {
      this.codeEditorOpen = false
      this.codeEditorNodeId = null
    },

    // AI model manager modal
    openAIModelManager() {
      this.aiModelManagerOpen = true
    },

    closeAIModelManager() {
      this.aiModelManagerOpen = false
    },

    toggleAIModelManager() {
      this.aiModelManagerOpen = !this.aiModelManagerOpen
    },

    // Node explorer modal
    /** Open the node explorer on a tab ('snippets' = the Example Flows list, unfiltered). */
    openNodeExplorer(tab: 'nodes' | 'snippets' = 'nodes') {
      this.nodeExplorerTab = tab
      this.nodeExplorerOpen = true
    },

    closeNodeExplorer() {
      this.nodeExplorerOpen = false
    },

    // Add Bluetooth Device modal
    // Pass a target to pair a device and bind it to an existing node; omit it for the
    // default "drop a new bound node" flow (the header button).
    openBluetoothDeviceManager(target: BluetoothPairTarget | null = null) {
      this.bluetoothPairTarget = target
      this.bluetoothDeviceManagerOpen = true
    },

    closeBluetoothDeviceManager() {
      this.bluetoothDeviceManagerOpen = false
      this.bluetoothPairTarget = null
    },

    // Help / keyboard-shortcuts modal
    openHelp() {
      this.helpOpen = true
    },

    closeHelp() {
      this.helpOpen = false
    },

    toggleHelp() {
      this.helpOpen = !this.helpOpen
    },

    setZoom(zoom: number) {
      this.zoom = Math.max(0.1, Math.min(4, zoom))
    },

    zoomIn() {
      this.setZoom(this.zoom * 1.2)
    },

    zoomOut() {
      this.setZoom(this.zoom / 1.2)
    },

    resetZoom() {
      this.zoom = 1
    },

    setPan(pan: { x: number; y: number }) {
      this.pan = pan
    },

    selectNodes(nodeIds: string[]) {
      this.selectedNodes = nodeIds
    },

    addToSelection(nodeId: string) {
      if (!this.selectedNodes.includes(nodeId)) {
        this.selectedNodes.push(nodeId)
      }
    },

    removeFromSelection(nodeId: string) {
      this.selectedNodes = this.selectedNodes.filter((id) => id !== nodeId)
    },

    toggleNodeSelection(nodeId: string) {
      if (this.selectedNodes.includes(nodeId)) {
        this.removeFromSelection(nodeId)
      } else {
        this.addToSelection(nodeId)
      }
    },

    clearSelection() {
      this.selectedNodes = []
    },

    setCanvasCursor(nodeId: string | null) {
      this.canvasCursor = nodeId
    },

    setWireDraft(draft: UIState['wireDraft']) {
      this.wireDraft = draft
    },

    clearWireDraft() {
      this.wireDraft = null
    },

    setHoveredNode(nodeId: string | null) {
      this.hoveredNode = nodeId
    },

    setInspectedNode(nodeId: string | null) {
      this.inspectedNode = nodeId
    },

    setTheme(theme: Theme) {
      this.theme = theme
      document.documentElement.setAttribute('data-theme', this.effectiveTheme)
    },

    toggleMinimap() {
      this.showMinimap = !this.showMinimap
    },

    toggleGrid() {
      this.showGrid = !this.showGrid
    },

    toggleSnapToGrid() {
      this.snapToGrid = !this.snapToGrid
    },

    togglePortValues() {
      this.showPortValues = !this.showPortValues
    },

    setGridSize(size: number) {
      this.gridSize = Math.max(10, Math.min(100, size))
    },

    // =========================================================================
    // View Mode
    // =========================================================================

    setViewMode(mode: ViewMode) {
      this.viewMode = mode
    },

    /** Enter perform mode for output `id` (the caller also goes fullscreen and shows the Control Panel). */
    startPerform(id: string) {
      this.performOutputId = id
    },

    endPerform() {
      this.performOutputId = null
    },

    toggleViewMode() {
      this.viewMode = this.viewMode === 'editor' ? 'controlPanel' : 'editor'
    },

    // =========================================================================
    // Control Panel
    // =========================================================================

    /**
     * Save each flow's share of the Control Panel (exposed controls + tile layouts) into that flow
     * (E4), so it travels with the flow: autosave, export, import and duplicate. An entry belongs to
     * the flow holding its node; entries for nodes in no flow stay in memory only.
     */
    persistControlPanel() {
      let flowsStore: ReturnType<typeof useFlowsStore>
      try {
        flowsStore = useFlowsStore()
      } catch {
        return // no active pinia (isolated tests)
      }
      const owner = new Map<string, string>()
      for (const f of flowsStore.flows) for (const n of f.nodes) owner.set(n.id, f.id)
      for (const f of flowsStore.flows) {
        const exposed = this.exposedControls.filter((c) => owner.get(c.nodeId) === f.id).map((c) => ({ ...c }))
        const layout = this.controlPanelLayout.filter((l) => owner.get(tileNodeId(l.nodeId)) === f.id).map((l) => ({ ...l }))
        const next = exposed.length || layout.length ? { exposed, layout } : undefined
        if (JSON.stringify(next) === JSON.stringify(f.controlPanel)) continue
        f.controlPanel = next
        f.updatedAt = new Date()
        f.dirty = true
      }
    },

    /**
     * Rebuild the working set from the flows (on load, and when flows are added: import,
     * duplicate). Entries already in memory for nodes a flow now holds are kept and written into
     * it. Until `markControlPanelImported()` is called (after the flows are saved), this also
     * merges in the old browser-global localStorage entries. Returns whether it did.
     */
    syncControlPanelFromFlows(): { importedLegacy: boolean } {
      let flowsStore: ReturnType<typeof useFlowsStore>
      try {
        flowsStore = useFlowsStore()
      } catch {
        return { importedLegacy: false }
      }
      const exposed = new Map<string, ExposedControl>()
      const layout = new Map<string, ControlLayout>()
      for (const f of flowsStore.flows) {
        for (const c of f.controlPanel?.exposed ?? []) exposed.set(c.id, { ...c })
        for (const l of f.controlPanel?.layout ?? []) layout.set(l.nodeId, { ...l })
      }
      const legacy = typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY_CONTROL_PANEL_IN_FLOWS) !== '1'
      const carried = [
        ...this.exposedControls,
        ...(legacy ? loadFromStorage<ExposedControl[]>(STORAGE_KEY_EXPOSED_CONTROLS, []) : []),
      ]
      const carriedLayout = [
        ...this.controlPanelLayout,
        ...(legacy ? loadFromStorage<ControlLayout[]>(STORAGE_KEY_CONTROL_LAYOUT, []) : []),
      ]
      for (const c of carried) if (!exposed.has(c.id)) exposed.set(c.id, { ...c })
      for (const l of carriedLayout) if (!layout.has(l.nodeId)) layout.set(l.nodeId, { ...l })
      this.exposedControls = [...exposed.values()]
      this.controlPanelLayout = [...layout.values()]
      this.persistControlPanel()
      return { importedLegacy: legacy }
    },

    /**
     * A flow was replaced by another tab's saved copy: its panel entries come from that copy only.
     * Carrying this tab's old entries over (as `syncControlPanelFromFlows` does) would write them
     * back and the two tabs would undo each other's changes.
     */
    replaceControlPanelForFlow(flow: { nodes: ReadonlyArray<{ id: string }>; controlPanel?: { exposed?: ExposedControl[]; layout?: ControlLayout[] } }) {
      const ids = new Set(flow.nodes.map((n) => n.id))
      this.exposedControls = [
        ...this.exposedControls.filter((c) => !ids.has(c.nodeId)),
        ...(flow.controlPanel?.exposed ?? []).map((c) => ({ ...c })),
      ]
      this.controlPanelLayout = [
        ...this.controlPanelLayout.filter((l) => !ids.has(tileNodeId(l.nodeId))),
        ...(flow.controlPanel?.layout ?? []).map((l) => ({ ...l })),
      ]
    },

    /**
     * Record that the old localStorage panel entries now live in saved flows, so they aren't
     * merged again. Call only after those flows were saved. The old keys stay for older builds.
     */
    markControlPanelImported() {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY_CONTROL_PANEL_IN_FLOWS, '1')
    },

    /**
     * Expose a control to the control panel
     */
    exposeControl(
      nodeId: string,
      controlId: string,
      label: string,
      options: { group?: string; size?: 'small' | 'medium' | 'large' } = {}
    ) {
      // Check if already exposed
      const existing = this.exposedControls.find(
        (c) => c.nodeId === nodeId && c.controlId === controlId
      )
      if (existing) {
        return existing
      }

      // Ensure default group exists
      if (!this.controlPanelGroups.some(g => g.id === 'default')) {
        this.controlPanelGroups.push({ id: 'default', name: 'Controls', order: 0, collapsed: false })
        saveToStorage(STORAGE_KEY_CONTROL_GROUPS, this.controlPanelGroups)
      }

      // Get the highest order in the target group
      const group = options.group ?? 'default'
      const groupControls = this.exposedControls.filter((c) => c.group === group)
      const maxOrder = groupControls.length > 0
        ? Math.max(...groupControls.map((c) => c.order))
        : -1

      const control: ExposedControl = {
        id: `${nodeId}:${controlId}`,
        nodeId,
        controlId,
        label,
        group,
        order: maxOrder + 1,
        size: options.size ?? 'medium',
      }

      this.exposedControls.push(control)
      // Persist — previously only unexpose/update saved, so a freshly exposed
      // control vanished on reload.
      this.persistControlPanel()
      return control
    },

    /**
     * Copy Control Panel state (exposed controls + tile positions) onto remapped node ids —
     * used by Duplicate Flow so the copy gets its own, independent panel instead of sharing
     * the original's (they used to share node ids, so moving a tile moved both).
     */
    cloneControlPanelForNodes(idMap: ReadonlyMap<string, string>) {
      if (idMap.size === 0) return
      const remapKey = (key: string): string | null => {
        const nodeId = tileNodeId(key)
        const to = idMap.get(nodeId)
        return to ? to + key.slice(nodeId.length) : null
      }
      const exposed: ExposedControl[] = []
      for (const c of this.exposedControls) {
        const to = idMap.get(c.nodeId)
        if (to) exposed.push({ ...c, id: `${to}:${c.controlId}`, nodeId: to })
      }
      const layouts: ControlLayout[] = []
      for (const l of this.controlPanelLayout) {
        const key = remapKey(l.nodeId)
        if (key) layouts.push({ ...l, nodeId: key })
      }
      if (exposed.length) {
        this.exposedControls = [...this.exposedControls, ...exposed]
        this.persistControlPanel()
      }
      if (layouts.length) {
        this.controlPanelLayout = [...this.controlPanelLayout, ...layouts]
        this.persistControlPanel()
      }
    },

    /**
     * Remove an exposed control
     */
    unexposeControl(nodeId: string, controlId: string) {
      this.exposedControls = this.exposedControls.filter(
        (c) => !(c.nodeId === nodeId && c.controlId === controlId)
      )
      this.persistControlPanel()
    },

    /**
     * Check if a control is exposed
     */
    isControlExposed(nodeId: string, controlId: string): boolean {
      return this.exposedControls.some(
        (c) => c.nodeId === nodeId && c.controlId === controlId
      )
    },

    /**
     * Update an exposed control's properties
     */
    updateExposedControl(
      id: string,
      updates: Partial<Pick<ExposedControl, 'label' | 'group' | 'order' | 'size'>>
    ) {
      const control = this.exposedControls.find((c) => c.id === id)
      if (control) {
        Object.assign(control, updates)
        this.persistControlPanel()
      }
    },

    /**
     * Reorder controls within a group
     */
    reorderControls(groupId: string, orderedIds: string[]) {
      orderedIds.forEach((id, index) => {
        const control = this.exposedControls.find((c) => c.id === id && c.group === groupId)
        if (control) {
          control.order = index
        }
      })
      this.persistControlPanel()
    },

    /**
     * Add a control panel group
     */
    addControlPanelGroup(name: string, color?: string): ControlPanelGroup {
      const maxOrder = this.controlPanelGroups.length > 0
        ? Math.max(...this.controlPanelGroups.map((g) => g.order))
        : -1

      const group: ControlPanelGroup = {
        id: `group-${Date.now()}`,
        name,
        order: maxOrder + 1,
        collapsed: false,
        color,
      }

      this.controlPanelGroups.push(group)
      saveToStorage(STORAGE_KEY_CONTROL_GROUPS, this.controlPanelGroups)
      return group
    },

    /**
     * Remove a control panel group (moves controls to default)
     */
    removeControlPanelGroup(groupId: string) {
      if (groupId === 'default') return // Can't remove default group

      // Move controls from this group to default
      this.exposedControls.forEach((c) => {
        if (c.group === groupId) {
          c.group = 'default'
        }
      })

      this.controlPanelGroups = this.controlPanelGroups.filter((g) => g.id !== groupId)
      this.persistControlPanel()
      saveToStorage(STORAGE_KEY_CONTROL_GROUPS, this.controlPanelGroups)
    },

    /**
     * Update a control panel group
     */
    updateControlPanelGroup(
      groupId: string,
      updates: Partial<Pick<ControlPanelGroup, 'name' | 'order' | 'collapsed' | 'color'>>
    ) {
      const group = this.controlPanelGroups.find((g) => g.id === groupId)
      if (group) {
        Object.assign(group, updates)
        saveToStorage(STORAGE_KEY_CONTROL_GROUPS, this.controlPanelGroups)
      }
    },

    /**
     * Toggle control panel edit mode
     */
    toggleControlPanelEditMode() {
      this.controlPanelEditMode = !this.controlPanelEditMode
    },

    /**
     * Get exposed controls grouped by group ID
     */
    getControlsByGroup(): Map<string, ExposedControl[]> {
      const map = new Map<string, ExposedControl[]>()

      // Initialize with all groups
      for (const group of this.controlPanelGroups) {
        map.set(group.id, [])
      }

      // Add controls to their groups
      for (const control of this.exposedControls) {
        const groupControls = map.get(control.group) ?? []
        groupControls.push(control)
        map.set(control.group, groupControls)
      }

      // Sort controls within each group by order
      for (const [, controls] of map) {
        controls.sort((a, b) => a.order - b.order)
      }

      return map
    },

    /**
     * Clean up exposed controls (and their panel tiles) for deleted nodes.
     *
     * Callers pass the ACTIVE flow's node ids, but exposed controls are stored
     * globally — so a control is kept while its node still exists in ANY open
     * flow (deleting a node in flow A used to wipe flow B's exposed controls).
     * `otherFlowNodeIds` is supplied by the caller when known; otherwise the
     * flows store is consulted lazily.
     */
    cleanupExposedControls(existingNodeIds: string[], otherFlowNodeIds?: Iterable<string>) {
      const keep = new Set(existingNodeIds)
      for (const id of otherFlowNodeIds ?? allFlowNodeIds()) keep.add(id)
      const before = this.exposedControls.length
      this.exposedControls = this.exposedControls.filter((c) => keep.has(c.nodeId))
      if (this.exposedControls.length !== before) {
        this.persistControlPanel()
      }
      this.pruneControlLayouts(keep)
    },

    // =========================================================================
    // Control Panel Layout (drag-drop grid)
    // =========================================================================

    /**
     * Check if a position collides with any existing layout
     */
    checkCollision(x: number, y: number, w: number, h: number, excludeNodeId?: string): boolean {
      return layoutCollides(this.controlPanelLayout, { x, y, w, h }, excludeNodeId)
    },

    /**
     * Find first valid position for a control using bin packing. `scope`
     * restricts collision to those tile keys (the active flow's tiles) — the
     * layout list is global, so other flows' tiles must not block placement.
     */
    findFirstValidPosition(w: number, h: number, gridCols: number = 12, scope?: ReadonlySet<string>): { x: number; y: number } {
      const layouts = scope ? this.controlPanelLayout.filter(l => scope.has(l.nodeId)) : this.controlPanelLayout
      return layoutFirstFit(layouts, w, h, gridCols)
    },

    /**
     * Get default size for a node type
     */
    getDefaultSize(nodeType: string): { w: number; h: number } {
      return defaultSize(nodeType)
    },

    /**
     * Get priority for a node type (higher = placed first)
     */
    getNodeTypePriority(nodeType: string): number {
      return typePriority(nodeType)
    },

    /**
     * Get layout for a tile, creating (and persisting) a default if missing.
     * Prefer {@link ensureControlLayouts} from views — it batches the writes and
     * keeps mutation out of computed getters.
     */
    getControlLayout(nodeId: string, nodeType?: string, gridCols: number = 12): ControlLayout {
      const existing = this.controlPanelLayout.find(l => l.nodeId === nodeId)
      if (existing) return existing
      const layout = placeItem(this.controlPanelLayout, { key: nodeId, nodeType: nodeType ?? 'unknown' }, gridCols)
      this.controlPanelLayout.push(layout)
      this.persistControlPanel()
      return layout
    },

    /**
     * Create layouts for any of `items` that don't have one yet, packing them
     * around the existing tiles of the SAME panel (other flows' tiles are
     * ignored). One storage write per call. Returns true if anything was added.
     */
    ensureControlLayouts(items: readonly LayoutItem[], gridCols: number): boolean {
      const scope = new Set(items.map(i => i.key))
      const existing = new Set(this.controlPanelLayout.map(l => l.nodeId))
      const missing = items.filter(i => !existing.has(i.key))
      if (missing.length === 0) return false
      const inScope = this.controlPanelLayout.filter(l => scope.has(l.nodeId))
      for (const item of missing) {
        const layout = placeItem(inScope, item, gridCols)
        inScope.push(layout)
        this.controlPanelLayout.push(layout)
      }
      this.persistControlPanel()
      return true
    },

    /**
     * Auto-layout the given tiles based on priority. Only those tiles are
     * replaced — tiles belonging to other flows are preserved (this used to
     * clear the whole global list, wiping every other flow's arrangement).
     */
    autoLayoutAll(nodes: Array<{ id: string; nodeType: string; size?: { w: number; h: number } }>, gridCols: number = 12) {
      const keys = new Set(nodes.map(n => n.id))
      const fresh = autoLayout(nodes.map(n => ({ key: n.id, nodeType: n.nodeType, size: n.size })), gridCols)
      this.controlPanelLayout = [
        ...this.controlPanelLayout.filter(l => !keys.has(l.nodeId)),
        ...fresh,
      ]
      this.persistControlPanel()
    },

    /**
     * Replace the given tiles' layouts in one write (e.g. adopting a reflowed
     * narrow-screen packing as the saved layout). Other tiles are untouched.
     */
    replaceControlLayouts(list: readonly ControlLayout[]) {
      const keys = new Set(list.map(l => l.nodeId))
      this.controlPanelLayout = [
        ...this.controlPanelLayout.filter(l => !keys.has(l.nodeId)),
        ...list.map(l => ({ ...l })),
      ]
      this.persistControlPanel()
    },

    /**
     * Update layout for a control node
     * Automatically marks as manually placed when position is updated
     */
    updateControlLayout(nodeId: string, updates: Partial<Omit<ControlLayout, 'nodeId'>>, markManual: boolean = true) {
      const layout = this.controlPanelLayout.find(l => l.nodeId === nodeId)
      if (layout) {
        Object.assign(layout, updates)
        // Mark as manually placed when user drags
        if (markManual && (updates.x !== undefined || updates.y !== undefined)) {
          layout.manuallyPlaced = true
        }
      } else {
        this.controlPanelLayout.push({
          nodeId,
          x: updates.x ?? 0,
          y: updates.y ?? 0,
          w: updates.w ?? 4,
          h: updates.h ?? 3,
          manuallyPlaced: markManual && (updates.x !== undefined || updates.y !== undefined),
        })
      }
      this.persistControlPanel()
    },

    /**
     * Commit a user move/resize of a tile without overlapping its panel-mates
     * (`scope` = the active panel's tile keys). The rect is clamped to the grid;
     * if it would overlap another tile it settles in the nearest free spot (a
     * resize that would overlap is rejected instead). Returns the final rect.
     */
    placeControlTile(
      key: string,
      rect: { x: number; y: number; w: number; h: number },
      gridCols: number,
      scope: ReadonlySet<string>,
      mode: 'move' | 'resize' = 'move',
    ): ControlLayout | null {
      const layout = this.controlPanelLayout.find(l => l.nodeId === key)
      if (!layout) return null
      const mates = this.controlPanelLayout.filter(l => scope.has(l.nodeId) && l.nodeId !== key)
      // A resize anchors the top-left: clamp the width to the space right of x
      // (clampRect alone would slide x left to fit, then collide with a neighbour).
      const r = mode === 'resize'
        ? clampRect({ ...rect, w: Math.min(rect.w, gridCols - Math.max(0, rect.x)) }, gridCols)
        : clampRect(rect, gridCols)
      if (mode === 'resize') {
        if (layoutCollides(mates, r)) return layout // reject: keep the last valid size
        Object.assign(layout, { w: r.w, h: r.h, x: r.x })
      } else {
        const p = findNearestFreePosition(mates, r, gridCols)
        Object.assign(layout, { x: p.x, y: p.y, w: r.w, h: r.h, manuallyPlaced: true })
      }
      this.persistControlPanel()
      return layout
    },

    /**
     * Remove layout for a node
     */
    removeControlLayout(nodeId: string) {
      this.controlPanelLayout = this.controlPanelLayout.filter(l => l.nodeId !== nodeId)
      this.persistControlPanel()
    },

    /**
     * Drop layout entries whose node no longer exists anywhere (`liveNodeIds`
     * should cover every open flow). Stale entries otherwise accumulate in
     * localStorage forever — removeControlLayout had no callers.
     */
    pruneControlLayouts(liveNodeIds: ReadonlySet<string>) {
      const before = this.controlPanelLayout.length
      this.controlPanelLayout = this.controlPanelLayout.filter(l => liveNodeIds.has(tileNodeId(l.nodeId)))
      if (this.controlPanelLayout.length !== before) {
        this.persistControlPanel()
      }
    },

    /**
     * Snap value to grid
     */
    snapToControlGrid(value: number): number {
      return Math.round(value / this.controlPanelGridSize) * this.controlPanelGridSize
    },

    // =========================================================================
    // Notifications (transient toasts)
    // =========================================================================

    /**
     * Show a transient toast. Returns its id. A non-positive `durationMs` keeps
     * it until dismissed manually (use for errors the user should acknowledge).
     */
    notify(message: string, level: NotificationLevel = 'info', durationMs = 6000): number {
      const id = ++notificationSeq
      this.notifications.push({ id, level, message })
      if (durationMs > 0) {
        setTimeout(() => this.dismissNotification(id), durationMs)
      }
      return id
    },

    dismissNotification(id: number) {
      this.notifications = this.notifications.filter((n) => n.id !== id)
    },
  },
})
