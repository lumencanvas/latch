import { ref, watch } from 'vue'
import { useFlowsStore, migrateStoredNode, type FlowState } from '@/stores/flows'
import { asPlaceholder } from '@/services/flowDoc'
import { savedVersion, versionToSave } from '@/services/nodeMigrations'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { useControlPanelStore } from '@/stores/controlPanel'
import { useConnectionsStore } from '@/stores/connections'
import { useHistoryStore } from '@/stores/history'
import { flowStorage, settingsStorage, initializeDatabase, type PersistedFlow } from '@/services/database'
import { CUSTOM_NODE_TYPE_IDS } from '@/registry/components'
import type { Node, Edge } from '@vue-flow/core'
import { clearBlankNumbers, fixLegacyNodeData } from '@/utils/legacyNodeData'
import { sanitizeBindings } from '@/services/input/bindings'
import { sanitizeMotions } from '@/services/input/recordMotion'
import { announceFlowChange, onFlowChangeElsewhere, type FlowChange } from '@/services/crossTab'
import { forgetFlowValues } from '@/services/data/store'
import { forgetFlowMemories } from '@/services/ai/characterMemory'

/**
 * Node types with their own bespoke Vue component, used by `toFlowState` to keep the Vue Flow `type`
 * on rehydration from IndexedDB. Kept identical to `registry/components.ts` (`CUSTOM_NODE_TYPE_IDS`) —
 * both now derive from the single source of truth (`definition.component`) so this rehydration path and
 * the fresh-add path (`resolveVueFlowType`) can never drift. A node migrated to a declarative `ui`
 * schema is absent from the source and so from both (→ 'custom' → BaseNode + NodeView).
 * (Exported so a test can pin that the two lists stay one source.)
 */
export const PERSISTENCE_SPECIAL_NODE_TYPES = CUSTOM_NODE_TYPE_IDS

// Debounce helper; `ms` is read at each call, so the wait can change (autosave backs off).
function debounce<T extends (...args: unknown[]) => unknown>(fn: T, ms: () => number): T {
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  return ((...args: unknown[]) => {
    if (timeoutId) clearTimeout(timeoutId)
    timeoutId = setTimeout(() => fn(...args), ms())
  }) as T
}

/**
 * Save status, one for the app (every usePersistence() caller shares it, so the status bar sees
 * what autosave and Save ran into). `saveFailures` counts writes failed in a row; any write that
 * succeeds resets it.
 */
const saveError = ref<string | null>(null)
const saveFailures = ref(0)

/**
 * One-time Control Panel upgrades run on load (the old localStorage entries merged into flows, each
 * flow sharing node ids given its own copy). Each is marked done only once the flows it changed are
 * saved; until then it's pending here, and the first save of every unsaved flow that succeeds marks
 * it. Marking it after a failed save would lose those entries; never marking it would run it again
 * on the next load and bring back entries taken out since.
 */
const pendingPanelMarks: Array<() => void> = []

export const AUTOSAVE_MS = 2000
export const AUTOSAVE_MAX_MS = 60_000

/** Autosave's wait: 2 s, doubling with each failed save in a row (disk full), up to a minute. */
export function autosaveDelay(failures: number): number {
  return failures ? Math.min(AUTOSAVE_MAX_MS, AUTOSAVE_MS * 2 ** failures) : AUTOSAVE_MS
}

function noteSaved(): void {
  saveError.value = null
  saveFailures.value = 0
}

function noteSaveFailed(error: unknown): void {
  saveError.value = error instanceof Error && error.message ? error.message : 'Failed to save flow'
  // Say so once per run of failures; the status bar keeps showing it until a save succeeds.
  if (saveFailures.value === 0) useUIStore().notify(`Couldn't save your changes: ${saveError.value}. LATCH will keep trying.`, 'error')
  saveFailures.value++
}

/**
 * Changes from other tabs, per flow, counted as they arrive: a reload that awaited IndexedDB is
 * dropped if another change to that flow (a delete) was handled meanwhile.
 */
const changeSeq = new Map<string, number>()
/** Flows deleted in this tab, by id, with their names: if another tab saves one, it comes back with a note. */
const deletedHere = new Map<string, string>()

/**
 * The flow whose connections the live connections store holds. Only that flow is saved with the
 * live connections; any other keeps what's stored for it. Set when a flow's connections are loaded
 * (at start, on switching flows), never on the switch itself: until the load lands, the live
 * connections are still the previous flow's.
 */
let liveConnectionsOf: string | null = null
/** Counts loads of a flow's connections: one that finds a later load started drops its result. */
let connectionsLoads = 0

/**
 * Writes on their way, by flow. A delete waits for them (or a write landing after it brings the
 * flow back), and so does reading another tab's save of a flow this tab is writing (or this tab
 * reads the store before its own write lands and holds a copy the store no longer has).
 */
const writing = new Map<string, Promise<unknown>>()
/** Flows being deleted in this tab: no save may write them meanwhile. */
const deleting = new Set<string>()
/**
 * A copy not yet saved, and the flow whose stored connections it takes (its nodes name them),
 * until its first save lands: a failed first save mustn't leave it with none.
 */
const connectionsOrigin = new Map<string, string>()

/** A flow's stored connections; for a copy not yet saved, its original's; none for a new flow. */
async function storedConnections(flowId: string): Promise<NonNullable<PersistedFlow['connections']>> {
  const own = (await flowStorage.getById(flowId))?.connections
  if (own) return own
  const origin = connectionsOrigin.get(flowId)
  return (origin ? (await flowStorage.getById(origin))?.connections : undefined) ?? []
}

/** A flow's connections, whether or not it's the open one: the live ones when they're its own. */
export async function connectionsOf(flowId: string): Promise<NonNullable<PersistedFlow['connections']>> {
  return liveConnectionsOf === flowId
    ? JSON.parse(JSON.stringify(useConnectionsStore().exportConnections()))
    : storedConnections(flowId)
}

function trackWrite<T>(flowId: string, write: Promise<T>): Promise<T> {
  const all = Promise.allSettled([writing.get(flowId), write])
  writing.set(flowId, all)
  void all.then(() => { if (writing.get(flowId) === all) writing.delete(flowId) })
  return write
}
const writesOf = (flowId: string): Promise<unknown> => writing.get(flowId) ?? Promise.resolve()

/** The shared save status, for the status bar. */
export function useSaveStatus() {
  return { saveError, saveFailures }
}

/** Tests: forget the save status. */
export function __resetSaveStatusForTest(): void {
  noteSaved()
}

/**
 * Composable for managing persistence
 */
/** A node about to be stored, stamped with its data version (a placeholder keeps the one it was saved at). */
function stampNodeVersion(node: Node): Node & { nodeVersion: number } {
  const data = (node.data ?? {}) as Record<string, unknown>
  const type = typeof data.nodeType === 'string' ? data.nodeType : ''
  return { ...node, nodeVersion: versionToSave(type, data) }
}

export function usePersistence() {
  const flowsStore = useFlowsStore()
  const uiStore = useUIStore()
  const controlPanel = useControlPanelStore()

  const isLoading = ref(false)
  const isSaving = ref(false)
  const lastSaveTime = ref<Date | null>(null)

  /**
   * Convert FlowState to PersistedFlow (includes all properties)
   */
  function toPersistedFlow(flow: FlowState, connectionsFrom: string = flow.id): PersistedFlow {
    const connectionsStore = useConnectionsStore()

    return {
      id: flow.id,
      name: flow.name,
      description: flow.description,
      // Each node carries the data version it's saved at, so a later version can migrate it.
      nodes: (JSON.parse(JSON.stringify(flow.nodes)) as Node[]).map(stampNodeVersion),
      edges: JSON.parse(JSON.stringify(flow.edges)),
      // Left unset unless they're live: `write` then keeps the stored ones (see liveConnectionsOf).
      connections: connectionsFrom === liveConnectionsOf ? JSON.parse(JSON.stringify(connectionsStore.exportConnections())) : undefined,
      createdAt: flow.createdAt,
      updatedAt: flow.updatedAt,
      // Subflow properties
      isSubflow: flow.isSubflow,
      subflowInputs: JSON.parse(JSON.stringify(flow.subflowInputs)),
      subflowOutputs: JSON.parse(JSON.stringify(flow.subflowOutputs)),
      icon: flow.icon,
      category: flow.category,
      open: flow.open !== false,
      ...(flow.runInBackground ? { runInBackground: true } : {}),
      ...(flow.controlPanel ? { controlPanel: JSON.parse(JSON.stringify(flow.controlPanel)) } : {}),
      ...(flow.presets && Object.keys(flow.presets).length ? { presets: JSON.parse(JSON.stringify(flow.presets)) } : {}),
      ...(flow.scenes?.length ? { scenes: JSON.parse(JSON.stringify(flow.scenes)) } : {}),
      ...(flow.bindings?.length ? { bindings: JSON.parse(JSON.stringify(flow.bindings)) } : {}),
      ...(flow.motions?.length ? { motions: JSON.parse(JSON.stringify(flow.motions)) } : {}),
    } as PersistedFlow
  }

  /**
   * Convert PersistedFlow to FlowState with migration
   */
  function toFlowState(persisted: PersistedFlow): FlowState {
    const specialNodeTypes = PERSISTENCE_SPECIAL_NODE_TYPES

    // Migrate nodes - ensure special nodes have correct Vue Flow type
    const savedVersionById = new Map(persisted.nodes.map((n) => [n.id, savedVersion((n as { nodeVersion?: unknown }).nodeVersion)]))
    const getDef = useNodesStore().getDefinition
    // nodeType first (nodes saved long ago have only `node.type`), then migrate: migration reads it.
    const typedNodes = persisted.nodes.map(node => {
      const nodeType = (node.data?.nodeType as string | undefined)
        ?? (node.type && node.type !== 'custom' && node.type !== 'default' ? node.type : undefined)

      // If nodeType is a special type, ensure Vue Flow type matches
      if (nodeType && specialNodeTypes.includes(nodeType)) {
        return {
          ...node,
          type: nodeType, // Use the special component
          data: {
            ...node.data,
            nodeType,
          },
        }
      }

      // For non-special nodes, use 'custom' (BaseNode)
      if (node.type !== 'custom' && node.type !== 'default' && !specialNodeTypes.includes(node.type as string)) {
        return {
          ...node,
          type: 'custom',
          data: {
            ...node.data,
            nodeType: nodeType ?? node.type,
          },
        }
      }

      return node
    })
    // A custom node may have gone since: its wires need ports to be on.
    const migratedNodes = typedNodes.map((node) => {
      const type = node.data?.nodeType
      return typeof type !== 'string' || getDef(type) ? migrateStoredNode(node, getDef) : asPlaceholder(node, persisted.edges)
    })

    return {
      id: persisted.id,
      name: persisted.name,
      description: persisted.description,
      nodes: clearBlankNumbers(fixLegacyNodeData(migratedNodes as Node[], persisted.edges as Edge[], (n) => savedVersionById.get(n.id) ?? 1), getDef),
      edges: persisted.edges,
      createdAt: persisted.createdAt,
      updatedAt: persisted.updatedAt,
      dirty: false,
      // Subflow properties (with migration for old flows)
      isSubflow: (persisted as FlowState).isSubflow ?? false,
      subflowInputs: (persisted as FlowState).subflowInputs ?? [],
      subflowOutputs: (persisted as FlowState).subflowOutputs ?? [],
      icon: (persisted as FlowState).icon,
      category: (persisted as FlowState).category,
      open: persisted.open !== false,
      ...(persisted.runInBackground ? { runInBackground: true } : {}),
      ...(persisted.controlPanel ? { controlPanel: persisted.controlPanel as FlowState['controlPanel'] } : {}),
      ...(persisted.presets ? { presets: persisted.presets as FlowState['presets'] } : {}),
      ...(persisted.scenes ? { scenes: persisted.scenes as FlowState['scenes'] } : {}),
      ...(persisted.bindings?.length ? { bindings: sanitizeBindings(persisted.bindings) } : {}),
      ...(persisted.motions?.length ? { motions: sanitizeMotions(persisted.motions) } : {}),
    }
  }

  /**
   * Load all flows from database
   */
  async function loadFlows(): Promise<void> {
    isLoading.value = true
    const connectionsStore = useConnectionsStore()

    try {
      const persistedFlows = await flowStorage.getAll()

      // Clear existing flows
      flowsStore.$patch({ flows: [], activeFlowId: null })

      // Add persisted flows
      for (const persisted of persistedFlows) {
        flowsStore.flows.push(toFlowState(persisted))
      }

      // Load settings to get last opened flow
      const settings = await settingsStorage.get()
      let activeFlowId: string | null = null

      const openIds = new Set(flowsStore.openFlows.map(f => f.id))
      if (settings?.lastOpenedFlowId && openIds.has(settings.lastOpenedFlowId)) {
        activeFlowId = settings.lastOpenedFlowId
      } else if (flowsStore.openFlows.length > 0) {
        activeFlowId = flowsStore.openFlows[0].id
      } else if (flowsStore.mainFlows.length > 0) {
        // Every flow was closed: reopen the most recently edited one rather than show nothing.
        const recent = [...flowsStore.mainFlows].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))[0]
        activeFlowId = recent.id
      }

      if (activeFlowId) {
        flowsStore.setActiveFlow(activeFlowId)

        // Load connections for the active flow
        const activePersistedFlow = persistedFlows.find(f => f.id === activeFlowId)
        if (activePersistedFlow?.connections) {
          connectionsStore.replaceConnections(activePersistedFlow.connections)
        }
        liveConnectionsOf = activeFlowId
      }
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Write a flow's snapshot, after any write of it already on its way (so they land in order).
   * Connections that weren't live are the stored ones (`storedConnections`). Nothing is written for
   * a flow deleted or being deleted meanwhile; returns whether it was written.
   */
  function write(persisted: PersistedFlow): Promise<boolean> {
    const earlier = writesOf(persisted.id)
    return trackWrite(persisted.id, (async () => {
      await earlier
      if (persisted.connections === undefined) persisted.connections = await storedConnections(persisted.id)
      if (deleting.has(persisted.id) || !flowsStore.getFlowById(persisted.id)) return false
      await flowStorage.save(persisted)
      connectionsOrigin.delete(persisted.id)
      return true
    })())
  }

  /**
   * Save a specific flow to database. `connectionsFrom`: a copy saved for the first time takes its
   * original's connections (its nodes name them).
   */
  async function saveFlow(flowId: string, opts: { connectionsFrom?: string } = {}): Promise<void> {
    const flow = flowsStore.getFlowById(flowId)
    if (!flow || deleting.has(flowId)) return

    isSaving.value = true

    if (opts.connectionsFrom && opts.connectionsFrom !== flowId) connectionsOrigin.set(flowId, opts.connectionsFrom)
    // Clean as of the snapshot: an edit during the write marks it dirty again (and autosave runs).
    const persisted = toPersistedFlow(flow, opts.connectionsFrom)
    flowsStore.markFlowSaved(flowId)
    try {
      if (!(await write(persisted))) return
      // Deleted meanwhile (here, or in another tab while this write was on its way): not saved.
      if (deleting.has(flowId)) return
      announceFlowChange({ kind: 'saved', flowId })
      lastSaveTime.value = new Date()
      noteSaved()
    } catch (error) {
      flow.dirty = true // not saved: keep it for the next save
      noteSaveFailed(error)
      console.error('Failed to save flow:', error)
    } finally {
      isSaving.value = false
    }
  }

  /**
   * Save, from the header and after an import: write every flow with unsaved changes. Flows this
   * tab hasn't changed are never written, because a second LATCH tab on the same origin holds its
   * own copy of every flow: writing them all brought back flows deleted in the other tab and could
   * overwrite its newer edits. Imports mark their flows dirty, so they are written here.
   */
  async function saveChangedFlows(): Promise<boolean> {
    isSaving.value = true
    try {
      return await saveDirtyFlows()
    } finally {
      isSaving.value = false
    }
  }

  /**
   * Save the active flow
   */
  async function saveActiveFlow(): Promise<void> {
    if (flowsStore.activeFlowId) {
      await saveFlow(flowsStore.activeFlowId)
    }
  }

  /**
   * Delete a flow from database
   */
  async function deleteFlow(flowId: string): Promise<void> {
    const name = flowsStore.getFlowById(flowId)?.name
    if (name !== undefined) deletedHere.set(flowId, name)
    deleting.add(flowId)
    try {
      // A write already on its way lands first, so the delete comes after it.
      await writesOf(flowId)
      await flowStorage.delete(flowId)
      // Out of memory before its Store values are forgotten, so its nodes can't write them back
      // meanwhile (callers' own deleteFlow after this is then a no-op).
      flowsStore.deleteFlow(flowId)
      connectionsOrigin.delete(flowId)
    } finally {
      deleting.delete(flowId)
    }
    await forgetFlowValues(flowId)
    await forgetFlowMemories(flowId) // and what its characters remember
    await window.electronAPI?.player?.forget(flowId) // and both of when it was played natively
    announceFlowChange({ kind: 'deleted', flowId })
  }

  /**
   * Another tab saved or deleted a flow: bring this tab's copy in line. A copy with unsaved edits
   * here is kept as it is (with a note), so nothing typed in this tab is thrown away.
   */
  async function applyFlowChangeElsewhere(change: FlowChange): Promise<void> {
    const seq = (changeSeq.get(change.flowId) ?? 0) + 1
    changeSeq.set(change.flowId, seq)
    if (change.kind === 'deleted') {
      deletedHere.delete(change.flowId)
      const local = flowsStore.getFlowById(change.flowId)
      if (!local) return
      // Edits still being written count as unsaved: the write lands after the other tab's delete and
      // keeps them, as saving would. Only memory is touched here: the stored row is the other tab's
      // business (deleting it again could delete a third tab's save of it).
      if (local.dirty || writing.has(local.id)) {
        uiStore.notify(`"${local.name}" was deleted in another tab. It stays here because it has unsaved changes; saving keeps it.`, 'warning')
        return
      }
      const wasActive = flowsStore.activeFlowId === local.id
      flowsStore.deleteFlow(local.id)
      connectionsOrigin.delete(local.id)
      void forgetFlowValues(local.id) // this tab's copies of its Store values
      if (wasActive && flowsStore.openFlows.length) flowsStore.setActiveFlow(flowsStore.openFlows[0].id)
      return
    }
    // This tab's own write of the flow, if one is on its way, lands first: read what's stored after it.
    await writesOf(change.flowId)
    const persisted = await flowStorage.getById(change.flowId)
    // A later change to this flow (a delete) was handled while this read was waiting: it wins.
    if (changeSeq.get(change.flowId) !== seq) return
    if (!persisted) return
    const local = flowsStore.getFlowById(change.flowId)
    if (local?.dirty) {
      uiStore.notify(`"${local.name}" was changed in another tab too. Saving here replaces that version.`, 'warning')
      return
    }
    const next = toFlowState(persisted)
    const i = flowsStore.flows.findIndex((f) => f.id === change.flowId)
    if (i === -1) {
      flowsStore.flows.push(next)
      // Deleted here, but another tab had unsaved changes and saved them (it said it would).
      const name = deletedHere.get(change.flowId)
      if (name !== undefined) {
        deletedHere.delete(change.flowId)
        uiStore.notify(`"${name}", deleted here, is back: another tab had unsaved changes to it and saved them.`, 'warning')
      }
    } else {
      // Keep this tab's choice of open tabs; take everything else from the saved copy.
      next.open = flowsStore.flows[i].open
      flowsStore.flows.splice(i, 1, next)
      controlPanel.replaceControlPanelForFlow(next)
      // Undo here would bring back this tab's older copy and save it over the other tab's.
      useHistoryStore().clearHistory(next.id)
      if (flowsStore.activeFlowId === next.id && liveConnectionsOf === next.id) useConnectionsStore().replaceConnections(persisted.connections ?? [])
    }
  }

  /**
   * Save UI settings
   */
  async function saveSettings(): Promise<void> {
    await settingsStorage.save({
      theme: uiStore.theme,
      showMinimap: uiStore.showMinimap,
      showGrid: uiStore.showGrid,
      snapToGrid: uiStore.snapToGrid,
      gridSize: uiStore.gridSize,
      sidebarWidth: uiStore.sidebarWidth,
      lastOpenedFlowId: flowsStore.activeFlowId,
    })
  }

  /**
   * Load UI settings
   */
  async function loadSettings(): Promise<void> {
    const settings = await settingsStorage.get()
    if (settings) {
      uiStore.setTheme(settings.theme)
      uiStore.showMinimap = settings.showMinimap
      uiStore.showGrid = settings.showGrid
      uiStore.snapToGrid = settings.snapToGrid
      uiStore.setGridSize(settings.gridSize)
      uiStore.setSidebarWidth(settings.sidebarWidth)
    }
  }

  /**
   * Save every flow with unsaved edits (each with its own connections: see liveConnectionsOf).
   */
  async function saveDirtyFlows(): Promise<boolean> {
    let failed: unknown = null
    let ok = true
    let wrote = false
    for (const flow of flowsStore.flows) {
      if (!flow.dirty || deleting.has(flow.id)) continue
      // Clean as of the snapshot: an edit during the write marks it dirty again (and autosave runs).
      const persisted = toPersistedFlow(flow)
      flowsStore.markFlowSaved(flow.id)
      try {
        if (!(await write(persisted))) continue
        announceFlowChange({ kind: 'saved', flowId: flow.id })
        lastSaveTime.value = new Date()
        wrote = true
      } catch (error) {
        flow.dirty = true // not saved: keep it for the next save
        ok = false
        failed = error
        console.error('Failed to save flow:', flow.id, error)
      }
    }
    // Every unsaved flow is written: the one-time panel upgrades they carried are done.
    if (ok && pendingPanelMarks.length) {
      for (const mark of pendingPanelMarks.splice(0)) mark()
    }
    // One pass is one try, however many flows failed in it.
    if (!ok) noteSaveFailed(failed)
    // Nothing failed and nothing is left unsaved (a failed flow may since have been deleted).
    else if (wrote || !flowsStore.flows.some((f) => f.dirty)) noteSaved()
    return ok
  }

  // Debounced auto-save. Saves every dirty flow, not only the active one: an edit followed by a
  // tab switch within the debounce (an AI agent building several flows, or a quick person) was
  // otherwise never written and vanished on reload. A failed write leaves its flow dirty, which
  // schedules the next try: the wait doubles with each failure in a row, so a full disk isn't
  // hammered every 2 s.
  const debouncedSave = debounce(async () => {
    await saveDirtyFlows()
  }, () => autosaveDelay(saveFailures.value))

  /**
   * Start auto-save watching
   */
  function startAutoSave(): void {
    // Watch for flow changes and auto-save
    // Any flow with unsaved changes, not only the open one: the engine writes into subflows, a
    // deleted port prunes wires in the flows that use it, the Control Panel splits across flows.
    watch(
      () => flowsStore.flows.filter((f) => f.dirty).map((f) => f.id).join('|'),
      (dirtyIds) => {
        if (dirtyIds) debouncedSave()
      }
    )

    // Save settings when they change
    watch(
      () => [
        uiStore.theme,
        uiStore.showMinimap,
        uiStore.showGrid,
        uiStore.snapToGrid,
        uiStore.gridSize,
        uiStore.sidebarWidth,
      ],
      () => {
        saveSettings()
      },
      { deep: true }
    )

    // Save last opened flow when it changes and load its connections
    watch(
      () => flowsStore.activeFlowId,
      async (newFlowId, oldFlowId) => {
        // The flow being left may have edits the debounce hasn't written yet: save it now, while
        // the live connections store still holds its connections.
        if (oldFlowId && flowsStore.getFlowById(oldFlowId)?.dirty) await saveDirtyFlows()

        // Save settings
        saveSettings()

        // Load connections for the new active flow (after a write of it on its way: a copy's first
        // save carries its original's). A later switch loads its own: this one then drops its result.
        if (newFlowId && newFlowId !== oldFlowId) {
          const load = ++connectionsLoads
          await writesOf(newFlowId)
          const stored = await storedConnections(newFlowId)
          if (load !== connectionsLoads || flowsStore.activeFlowId !== newFlowId) return
          // The flow has none (a new flow): clear the previous flow's.
          useConnectionsStore().replaceConnections(stored)
          liveConnectionsOf = newFlowId
        }
      }
    )
  }

  /**
   * Initialize persistence
   */
  async function initialize(): Promise<void> {
    await initializeDatabase()
    await loadSettings()
    try {
      await loadFlows()
    } catch (e) {
      // Whatever loaded is in memory: still save it, and still hear the other tabs.
      console.error('[persistence] Loading the library stopped partway:', e)
    }
    // Other tabs' saves and deletes (services/crossTab.ts).
    onFlowChangeElsewhere((change) => { void applyFlowChangeElsewhere(change) })
    // Control Panel state lives in the flows (E4). The first run also merges the old localStorage
    // copy into them; it can touch any flow, and autosave only fires on the active flow's edits,
    // so save every dirty flow now and only then mark the import done.
    const { importedLegacy } = controlPanel.syncControlPanelFromFlows()
    // Flows sharing node ids (from before imports renewed them) each get the entries they showed.
    const shared = controlPanel.shareEntriesOfSharedNodes()
    // Marked done by the first save of every unsaved flow that succeeds: this one, or autosave's retry.
    if (importedLegacy) pendingPanelMarks.push(() => controlPanel.markControlPanelImported())
    if (shared) pendingPanelMarks.push(() => controlPanel.markControlPanelPerFlow())
    await saveDirtyFlows()
    // A flow that arrives later (import, paste, duplicate, example) brings its panel with it.
    watch(
      () => flowsStore.flows.map((f) => f.id).join('|'),
      () => {
        controlPanel.syncControlPanelFromFlows()
        debouncedSave()
      },
    )
    startAutoSave()
  }

  return {
    isLoading,
    isSaving,
    lastSaveTime,
    saveError,
    loadFlows,
    saveFlow,
    saveActiveFlow,
    saveChangedFlows,
    saveDirtyFlows,
    deleteFlow,
    saveSettings,
    loadSettings,
    initialize,
  }
}
