/**
 * The Control Panel: exposed controls, their groups, and the tile layout. Saved in each flow
 * (`FlowState.controlPanel`, E4) through `persistControlPanel`; this store holds the working set
 * across all flows. Moved out of the ui store (refactor 3.3), which keeps the UI chrome.
 */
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

/** The flows store, or null without an active pinia (isolated tests). */
function flowsOrNull(): ReturnType<typeof useFlowsStore> | null {
  try {
    return useFlowsStore()
  } catch {
    return null
  }
}

/** Every node id across all open flows. */
function allFlowNodeIds(): string[] {
  return flowsOrNull()?.flows.flatMap(f => f.nodes.map(n => n.id)) ?? [] // no pinia: the caller's ids
}

/**
 * The flow an entry for `nodeId` goes in when the caller doesn't say: the active flow if it holds
 * the node, else the first flow that does; undefined when none does (kept in memory only).
 */
function flowOf(nodeId: string): string | undefined {
  const flows = flowsOrNull()
  if (!flows) return undefined
  const active = flows.activeFlow
  if (active?.nodes.some((n) => n.id === nodeId)) return active.id
  return flows.flows.find((f) => f.nodes.some((n) => n.id === nodeId))?.id
}

/** An entry's flow: its own, or for one that doesn't carry it, the flow holding its node. */
function flowOfEntry(e: { flowId?: string; nodeId: string }): string | undefined {
  return e.flowId ?? flowOf(tileNodeId(e.nodeId))
}

/** `{ flowId }` when there is one: entries for a node in no flow carry none. */
const flowField = (flowId: string | undefined): { flowId?: string } => (flowId ? { flowId } : {})

/** An entry as saved in its flow (the flow it's saved in says which; no `flowId`). */
function withoutFlow<T extends { flowId?: string }>(e: T): Omit<T, 'flowId'> {
  const out: T = { ...e }
  delete out.flowId
  return out
}

/** Whether an entry's node is still in its flow (or, when its flow isn't known, in `live`). */
function entryAlive(e: { flowId?: string; nodeId: string }, live: ReadonlySet<string>): boolean {
  const node = tileNodeId(e.nodeId)
  const flowId = flowOfEntry(e)
  const flow = flowId ? flowsOrNull()?.flows.find((f) => f.id === flowId) : undefined
  return flow ? flow.nodes.some((n) => n.id === node) : live.has(node)
}

// LocalStorage keys
// Exposed controls and tile layouts used to live here, global to the browser; since E4 they are
// saved in each flow (FlowState.controlPanel). These keys are only read once, to import them.
const STORAGE_KEY_EXPOSED_CONTROLS = 'clasp-exposed-controls'
const STORAGE_KEY_CONTROL_GROUPS = 'clasp-control-groups'
const STORAGE_KEY_CONTROL_LAYOUT = 'latch-control-layout'
/** Set once the old localStorage panel entries have been imported into flows (E4). */
const STORAGE_KEY_CONTROL_PANEL_IN_FLOWS = 'latch-control-panel-in-flows'
/** Set once flows sharing node ids got their own copies of the entries (`shareEntriesOfSharedNodes`). */
const STORAGE_KEY_CONTROL_PANEL_PER_FLOW = 'latch-control-panel-per-flow'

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
  /**
   * The flow holding the node. Entries belong to a flow, not only to a node id: two flows can
   * hold the same node ids (libraries from before fresh ids on import). In memory only: an entry
   * is saved in its flow, without it.
   */
  flowId?: string
}

/** A tile's place on the grid, and (in memory) the flow it belongs to, as for exposed controls. */
export type PanelTile = ControlLayout & { flowId?: string }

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

interface ControlPanelState {
  exposedControls: ExposedControl[]
  controlPanelGroups: ControlPanelGroup[]
  controlPanelEditMode: boolean
  controlPanelLayout: PanelTile[] // Positions/sizes for control nodes
  controlPanelGridSize: number // Grid cell size in pixels
}

export const useControlPanelStore = defineStore('controlPanel', {
  state: (): ControlPanelState => ({
    // The working set across all flows; each flow saves its own share (persistControlPanel).
    exposedControls: [],
    controlPanelGroups: loadFromStorage<ControlPanelGroup[]>(STORAGE_KEY_CONTROL_GROUPS, [
      { id: 'default', name: 'Controls', order: 0, collapsed: false },
    ]),
    controlPanelEditMode: false,
    controlPanelLayout: [],
    controlPanelGridSize: 20, // 20px grid cells
  }),

  getters: {
    /** One flow's exposed controls. */
    exposedIn: (state) => (flowId: string): ExposedControl[] =>
      state.exposedControls.filter((c) => flowOfEntry(c) === flowId),
    /** One flow's tiles. */
    tilesIn: (state) => (flowId: string): PanelTile[] =>
      state.controlPanelLayout.filter((l) => flowOfEntry(l) === flowId),
  },

  actions: {
    /**
     * Save each flow's share of the Control Panel (exposed controls + tile layouts) into that flow
     * (E4), so it travels with the flow: autosave, export, import and duplicate. An entry belongs to
     * its flow (one made without a flow joins the flow holding its node, from then on); entries for
     * nodes in no flow stay in memory only.
     */
    persistControlPanel() {
      const flowsStore = flowsOrNull()
      if (!flowsStore) return // no active pinia (isolated tests)
      for (const e of [...this.exposedControls, ...this.controlPanelLayout]) {
        if (!e.flowId) Object.assign(e, flowField(flowOfEntry(e)))
      }
      for (const f of flowsStore.flows) {
        const exposed = this.exposedControls.filter((c) => c.flowId === f.id).map(withoutFlow)
        const layout = this.controlPanelLayout.filter((l) => l.flowId === f.id).map(withoutFlow)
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
      const flowsStore = flowsOrNull()
      if (!flowsStore) return { importedLegacy: false }
      // Keyed by flow and id: two flows can hold entries for the same node id.
      const key = (flowId: string | undefined, id: string) => `${flowId ?? ''}\n${id}`
      const exposed = new Map<string, ExposedControl>()
      const layout = new Map<string, PanelTile>()
      for (const f of flowsStore.flows) {
        for (const c of f.controlPanel?.exposed ?? []) exposed.set(key(f.id, c.id), { ...c, flowId: f.id })
        for (const l of f.controlPanel?.layout ?? []) layout.set(key(f.id, l.nodeId), { ...l, flowId: f.id })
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
      for (const c of carried) {
        const flowId = flowOfEntry(c)
        if (!exposed.has(key(flowId, c.id))) exposed.set(key(flowId, c.id), { ...c, ...flowField(flowId) })
      }
      for (const l of carriedLayout) {
        const flowId = flowOfEntry(l)
        if (!layout.has(key(flowId, l.nodeId))) layout.set(key(flowId, l.nodeId), { ...l, ...flowField(flowId) })
      }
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
    replaceControlPanelForFlow(flow: { id: string; nodes: ReadonlyArray<{ id: string }>; controlPanel?: { exposed?: ExposedControl[]; layout?: ControlLayout[] } }) {
      const ids = new Set(flow.nodes.map((n) => n.id))
      // This flow's entries; for one without a flow, those for its nodes (as before entries had one).
      const mine = (e: { flowId?: string; nodeId: string }) =>
        e.flowId ? e.flowId === flow.id : ids.has(tileNodeId(e.nodeId))
      this.exposedControls = [
        ...this.exposedControls.filter((c) => !mine(c)),
        ...(flow.controlPanel?.exposed ?? []).map((c) => ({ ...c, flowId: flow.id })),
      ]
      this.controlPanelLayout = [
        ...this.controlPanelLayout.filter((l) => !mine(l)),
        ...(flow.controlPanel?.layout ?? []).map((l) => ({ ...l, flowId: flow.id })),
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
     * Once per library, on load. Before entries carried their flow (1.10.1 and earlier), the panel
     * showed an entry in every flow holding its node but saved it in only one of them, and two
     * flows could hold the same node ids (the same file imported twice, before imports renewed
     * ids). Each flow holding such a node now gets its own copy of the entries for it, so it shows
     * the panel it showed before. Returns whether it ran; mark it with `markControlPanelPerFlow()`
     * once the flows are saved, so entries taken out of a flow later don't come back.
     */
    shareEntriesOfSharedNodes(): boolean {
      if (typeof localStorage === 'undefined' || localStorage.getItem(STORAGE_KEY_CONTROL_PANEL_PER_FLOW) === '1') return false
      const flowsStore = flowsOrNull()
      if (!flowsStore) return false
      const holders = new Map<string, string[]>() // node id → the flows holding it
      for (const f of flowsStore.flows) for (const n of f.nodes) holders.set(n.id, [...(holders.get(n.id) ?? []), f.id])
      const copies = <T extends { flowId?: string; nodeId: string }>(list: T[], idOf: (e: T) => string): T[] => {
        const have = new Set(list.map((e) => `${e.flowId ?? ''}\n${idOf(e)}`))
        const added: T[] = []
        for (const e of list) {
          if (!e.flowId) continue
          for (const flowId of holders.get(tileNodeId(e.nodeId)) ?? []) {
            const k = `${flowId}\n${idOf(e)}`
            if (have.has(k)) continue
            have.add(k)
            added.push({ ...e, flowId })
          }
        }
        return added
      }
      const exposed = copies(this.exposedControls, (c) => c.id)
      const layout = copies(this.controlPanelLayout, (l) => l.nodeId)
      if (exposed.length) this.exposedControls = [...this.exposedControls, ...exposed]
      if (layout.length) this.controlPanelLayout = [...this.controlPanelLayout, ...layout]
      if (exposed.length || layout.length) this.persistControlPanel()
      return true
    },

    /** Record that `shareEntriesOfSharedNodes` ran and its flows were saved. */
    markControlPanelPerFlow() {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY_CONTROL_PANEL_PER_FLOW, '1')
    },

    /**
     * Expose a control to the control panel
     */
    exposeControl(
      nodeId: string,
      controlId: string,
      label: string,
      options: { group?: string; size?: 'small' | 'medium' | 'large'; flowId?: string } = {}
    ) {
      // In the flow given, else the one holding the node (the active flow first).
      const flowId = options.flowId ?? flowOf(nodeId)
      // Check if already exposed
      const existing = this.exposedControls.find(
        (c) => flowOfEntry(c) === flowId && c.nodeId === nodeId && c.controlId === controlId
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
        ...flowField(flowId),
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
     * the original's (they used to share node ids, so moving a tile moved both). `fromFlowId`: the
     * original, whose entries are copied (without it, every entry for a mapped node is). Each copy
     * goes in the flow now holding its new node.
     */
    cloneControlPanelForNodes(idMap: ReadonlyMap<string, string>, fromFlowId?: string) {
      if (idMap.size === 0) return
      const fromHere = (e: { flowId?: string; nodeId: string }) => fromFlowId === undefined || flowOfEntry(e) === fromFlowId
      const remapKey = (key: string): string | null => {
        const nodeId = tileNodeId(key)
        const to = idMap.get(nodeId)
        return to ? to + key.slice(nodeId.length) : null
      }
      const exposed: ExposedControl[] = []
      for (const c of this.exposedControls) {
        const to = idMap.get(c.nodeId)
        if (to && fromHere(c)) exposed.push({ ...withoutFlow(c), id: `${to}:${c.controlId}`, nodeId: to, ...flowField(flowOf(to)) })
      }
      const layouts: PanelTile[] = []
      for (const l of this.controlPanelLayout) {
        const key = remapKey(l.nodeId)
        if (key && fromHere(l)) layouts.push({ ...withoutFlow(l), nodeId: key, ...flowField(flowOf(tileNodeId(key))) })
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
    unexposeControl(nodeId: string, controlId: string, flowId: string | undefined = flowOf(nodeId)) {
      this.exposedControls = this.exposedControls.filter(
        (c) => !(flowOfEntry(c) === flowId && c.nodeId === nodeId && c.controlId === controlId)
      )
      this.persistControlPanel()
    },

    /**
     * Check if a control is exposed
     */
    isControlExposed(nodeId: string, controlId: string, flowId: string | undefined = flowOf(nodeId)): boolean {
      return this.exposedControls.some(
        (c) => flowOfEntry(c) === flowId && c.nodeId === nodeId && c.controlId === controlId
      )
    },

    /**
     * Update an exposed control's properties
     */
    updateExposedControl(
      id: string,
      updates: Partial<Pick<ExposedControl, 'label' | 'group' | 'order' | 'size'>>,
      flowId: string | undefined = flowOf(tileNodeId(id)),
    ) {
      const control = this.exposedControls.find((c) => c.id === id && flowOfEntry(c) === flowId)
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
     * A control is kept while its node is still in its own flow (deleting a node in flow A used to
     * wipe flow B's exposed controls; and B holding a node with the same id kept A's). An entry
     * whose flow isn't known is kept while its node is in `existingNodeIds` (the active flow's) or
     * `otherFlowNodeIds` (by default, every flow's).
     */
    cleanupExposedControls(existingNodeIds: string[], otherFlowNodeIds?: Iterable<string>) {
      const keep = new Set(existingNodeIds)
      for (const id of otherFlowNodeIds ?? allFlowNodeIds()) keep.add(id)
      const before = this.exposedControls.length
      this.exposedControls = this.exposedControls.filter((c) => entryAlive(c, keep))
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
     * Hide a tile from its flow's panel, or show it again (Edit Layout's × and Add menu). A hidden
     * tile keeps its entry, so it isn't placed again as a new tile; shown, it goes back to its cell,
     * or the first free one if a visible tile (`visible`) took that.
     */
    setTileHidden(
      key: string,
      hidden: boolean,
      opts: { flowId?: string; gridCols?: number; visible?: ReadonlySet<string> } = {},
    ) {
      const flowId = opts.flowId ?? flowOf(tileNodeId(key))
      const entry = this.controlPanelLayout.find(l => flowOfEntry(l) === flowId && l.nodeId === key)
      if (!entry || !!entry.hidden === hidden) return
      if (hidden) {
        entry.hidden = true
      } else {
        delete entry.hidden
        const others = this.controlPanelLayout.filter(l =>
          flowOfEntry(l) === flowId && l.nodeId !== key && !l.hidden && (!opts.visible || opts.visible.has(l.nodeId)))
        const cols = opts.gridCols ?? 12
        if (entry.x + entry.w > cols || layoutCollides(others, entry, key)) {
          Object.assign(entry, layoutFirstFit(others, Math.min(entry.w, cols), entry.h, cols))
          entry.w = Math.min(entry.w, cols)
        }
      }
      this.persistControlPanel()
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
    getControlLayout(nodeId: string, nodeType?: string, gridCols: number = 12, flowId: string | undefined = flowOf(tileNodeId(nodeId))): PanelTile {
      const existing = this.controlPanelLayout.find(l => flowOfEntry(l) === flowId && l.nodeId === nodeId)
      if (existing) return existing
      const mates = this.controlPanelLayout.filter(l => flowOfEntry(l) === flowId)
      const layout: PanelTile = { ...placeItem(mates, { key: nodeId, nodeType: nodeType ?? 'unknown' }, gridCols), ...flowField(flowId) }
      this.controlPanelLayout.push(layout)
      this.persistControlPanel()
      return layout
    },

    /**
     * Create layouts for any of `items` that don't have one yet, packing them
     * around the existing tiles of the SAME panel (other flows' tiles are
     * ignored). `flowId`: the panel's flow (by default, the one holding the
     * first item's node). One storage write per call. Returns true if anything was added.
     */
    ensureControlLayouts(items: readonly LayoutItem[], gridCols: number, flowId: string | undefined = items.length ? flowOf(tileNodeId(items[0].key)) : undefined): boolean {
      const scope = new Set(items.map(i => i.key))
      const own = this.controlPanelLayout.filter(l => flowOfEntry(l) === flowId)
      const existing = new Set(own.map(l => l.nodeId))
      const missing = items.filter(i => !existing.has(i.key))
      if (missing.length === 0) return false
      const inScope = own.filter(l => scope.has(l.nodeId))
      for (const item of missing) {
        const layout: PanelTile = { ...placeItem(inScope, item, gridCols), ...flowField(flowId) }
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
    autoLayoutAll(
      nodes: Array<{ id: string; nodeType: string; size?: { w: number; h: number } }>,
      gridCols: number = 12,
      flowId?: string,
    ) {
      const fresh = autoLayout(nodes.map(n => ({ key: n.id, nodeType: n.nodeType, size: n.size })), gridCols)
      this.replaceTiles(fresh, flowId)
      this.persistControlPanel()
    },

    /**
     * Replace the given tiles' layouts in one write (e.g. adopting a reflowed
     * narrow-screen packing as the saved layout). Other tiles are untouched.
     */
    replaceControlLayouts(list: readonly ControlLayout[], flowId?: string) {
      this.replaceTiles(list, flowId)
      this.persistControlPanel()
    },

    /**
     * Put `list` in place of the tiles with the same keys in the same flows: `flowId`, else each
     * tile's own flow (the one holding its node). Doesn't save; the callers do.
     */
    replaceTiles(list: readonly PanelTile[], flowId?: string) {
      const flowFor = (key: string) => flowId ?? flowOf(tileNodeId(key))
      const at = (f: string | undefined, key: string) => `${f ?? ''}\n${key}`
      const replaced = new Set(list.map(l => at(flowFor(l.nodeId), l.nodeId)))
      this.controlPanelLayout = [
        ...this.controlPanelLayout.filter(l => !replaced.has(at(flowOfEntry(l), l.nodeId))),
        ...list.map(l => ({ ...withoutFlow(l), ...flowField(flowFor(l.nodeId)) })),
      ]
    },

    /**
     * Update layout for a control node
     * Automatically marks as manually placed when position is updated
     */
    updateControlLayout(
      nodeId: string,
      updates: Partial<Omit<ControlLayout, 'nodeId'>>,
      markManual: boolean = true,
      flowId: string | undefined = flowOf(tileNodeId(nodeId)),
    ) {
      const layout = this.controlPanelLayout.find(l => flowOfEntry(l) === flowId && l.nodeId === nodeId)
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
          ...flowField(flowId),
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
      flowId: string | undefined = flowOf(tileNodeId(key)),
    ): PanelTile | null {
      const layout = this.controlPanelLayout.find(l => flowOfEntry(l) === flowId && l.nodeId === key)
      if (!layout) return null
      const mates = this.controlPanelLayout.filter(l => flowOfEntry(l) === flowId && scope.has(l.nodeId) && l.nodeId !== key)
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
    removeControlLayout(nodeId: string, flowId: string | undefined = flowOf(tileNodeId(nodeId))) {
      this.controlPanelLayout = this.controlPanelLayout.filter(l => !(flowOfEntry(l) === flowId && l.nodeId === nodeId))
      this.persistControlPanel()
    },

    /**
     * Drop tiles whose node is no longer in their flow (for a tile whose flow isn't known: in
     * `liveNodeIds`, which should cover every open flow). Stale entries otherwise accumulate.
     */
    pruneControlLayouts(liveNodeIds: ReadonlySet<string>) {
      const before = this.controlPanelLayout.length
      this.controlPanelLayout = this.controlPanelLayout.filter(l => entryAlive(l, liveNodeIds))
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
  },
})
