import { defineStore } from 'pinia'
import type { SnippetStep, SnippetStepsTracking } from '@/utils/snippetSteps'

export type Theme = 'light' | 'dark' | 'system'

export type NotificationLevel = 'info' | 'success' | 'warning' | 'error'

/** A button on a toast: what it says and what it does. */
export interface NotificationAction {
  label: string
  run: () => void | Promise<void>
}

/** A transient, user-facing toast message. */
export interface AppNotification {
  id: number
  level: NotificationLevel
  message: string
  action?: NotificationAction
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

/** A few nodes wired together, placed from the top left one at 0, 0. `name` is for the undo step. */
export interface NodeGroup {
  name: string
  nodes: { id: string; nodeType: string; position: { x: number; y: number }; data?: Record<string, unknown> }[]
  edges: { source: string; sourceHandle: string; target: string; targetHandle: string }[]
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

  // What the palette and the dialogs want added: the editor puts each in the middle of what the
  // canvas shows (they're outside the Vue Flow tree, so they can't tell where that is). A queue,
  // so several requests in one tick aren't lost.
  pendingNodeAdds: Array<string | { nodeType: string; data: Record<string, unknown> } | NodeGroup>
  /** Nodes dragged from the sidebar and released over the canvas, at their client point. */
  pendingNodeDrops: { nodeType: string; clientX: number; clientY: number; data?: Record<string, unknown> }[]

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
  /** The tab the explorer opens on. */
  nodeExplorerTab: 'nodes' | 'snippets'
  /** Example flow being placed: its outline follows the cursor until a click drops it (null = none). */
  placingSnippetId: string | null
  /** Example flow to open in a new tab. The editor takes it. */
  openingSnippetId: string | null
  /** A "Start here" example's steps, shown beside the flow it went into until closed (decision 14). */
  snippetSteps: {
    flowId: string
    name: string
    steps: SnippetStep[]
    /** For steps with a check: what placing the example made (absent = no step is checked). */
    tracking?: SnippetStepsTracking
    /** Steps whose check has passed (they stay ticked). */
    done: boolean[]
  } | null
  /** A node to select and pan to. The editor takes it. */
  focusingNodeId: string | null

  // Add Bluetooth Device modal
  bluetoothDeviceManagerOpen: boolean
  // When set, the panel pairs a device and binds it to THIS existing node's `deviceId`
  // (instead of dropping a new node). Cleared on close.
  bluetoothPairTarget: BluetoothPairTarget | null

  // Help / keyboard-shortcuts modal
  helpOpen: boolean

  /** The dialog for custom nodes: what's there, and adding one. */
  customNodesOpen: boolean

  /** The canvas's zoom, as the editor last had it. The editor writes it; setting it moves nothing. */
  zoom: number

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

  /** Counts what's been asked of the editor: App shows it for each, whichever view was open. */
  editorAsks: number
  /** Perform mode (2.2): the Main Output shown large beside the Control Panel, fullscreen. Not saved. */
  performOutputId: string | null
  /** Kiosk mode (desktop, 1.13.0): the output alone, no panel, no hints. Not saved. */
  kiosk: boolean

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
    openingSnippetId: null,
    snippetSteps: null,
    focusingNodeId: null,

    // Add Bluetooth Device modal
    bluetoothDeviceManagerOpen: false,
    bluetoothPairTarget: null,

    // Help / keyboard-shortcuts modal
    helpOpen: false,
    customNodesOpen: false,

    // Canvas
    zoom: 1,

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

    editorAsks: 0,
    performOutputId: null,
    kiosk: false,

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

    /** Go to the editor. What only it can do asks for it, or nothing happens on the Control Panel. */
    showEditor() {
      this.editorAsks++
    },

    /**
     * Ask the editor for a node in the middle of the canvas. `data` starts it with settings (a
     * Subflow node with its subflow chosen). On a phone the palette closes, so the node shows.
     */
    requestNodeAdd(nodeType: string, data?: Record<string, unknown>) {
      this.queueNodeAdd(data ? { nodeType, data } : nodeType)
    },

    /** The same for a few nodes wired together. They end up selected. */
    requestNodeGroupAdd(group: NodeGroup) {
      this.queueNodeAdd(group)
    },

    queueNodeAdd(add: UIState['pendingNodeAdds'][number]) {
      this.pendingNodeAdds.push(add)
      this.showEditor()
      if (this.isMobile) this.sidebarOpen = false
    },

    /** Start placing an example flow on the canvas (the editor shows it under the cursor). */
    beginSnippetPlacement(id: string) {
      this.placingSnippetId = id
      this.showEditor()
    },
    cancelSnippetPlacement() {
      this.placingSnippetId = null
    },
    /** Show a sidebar panel (opening the sidebar if it is collapsed). */
    openSidebarTab(tab: 'nodes' | 'flows' | 'assets' | 'connections' | 'mappings') {
      this.sidebarTab = tab
      this.sidebarOpen = true
      this.showEditor()
    },
    /** Select a node and pan the canvas to it. */
    requestFocusNode(id: string) {
      this.focusingNodeId = id
      this.showEditor()
    },
    /** Show an example's steps beside flow `flowId` (nothing when it has none). */
    showSnippetSteps(flowId: string | null, snippet: { name: string; steps?: SnippetStep[] }, tracking?: SnippetStepsTracking) {
      this.snippetSteps = flowId && snippet.steps?.length
        ? { flowId, name: snippet.name, steps: [...snippet.steps], tracking, done: snippet.steps.map(() => false) }
        : null
    },
    /** Tick a checked step off (it stays ticked). */
    markSnippetStepDone(index: number) {
      const s = this.snippetSteps
      if (s && index >= 0 && index < s.done.length && !s.done[index]) s.done[index] = true
    },
    dismissSnippetSteps() {
      this.snippetSteps = null
    },
    /** Open an example flow as a new flow tab. */
    requestOpenSnippet(id: string) {
      this.openingSnippetId = id
      this.showEditor()
    },
    /** Add a node where a sidebar drag was released (client coordinates). */
    requestNodeDrop(nodeType: string, clientX: number, clientY: number, data?: Record<string, unknown>) {
      this.pendingNodeDrops.push({ nodeType, clientX, clientY, ...(data ? { data } : {}) })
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

    /** Select a node, and show its properties. */
    inspectNode(nodeId: string) {
      this.selectNodes([nodeId])
      this.setInspectedNode(nodeId)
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
    // Performing
    // =========================================================================

    /** Enter perform mode for output `id` (the caller also goes fullscreen and shows the Control Panel). */
    startPerform(id: string) {
      this.performOutputId = id
    },

    endPerform() {
      this.performOutputId = null
    },

    // =========================================================================
    // Notifications (transient toasts)
    // =========================================================================

    /**
     * Show a transient toast. Returns its id. A non-positive `durationMs` keeps
     * it until dismissed manually (use for errors the user should acknowledge).
     * `action` adds a button (such as Reload).
     */
    notify(message: string, level: NotificationLevel = 'info', durationMs = 6000, action?: NotificationAction): number {
      const id = ++notificationSeq
      this.notifications.push(action ? { id, level, message, action } : { id, level, message })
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
