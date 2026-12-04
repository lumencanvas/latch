import { hostsSubflow } from '@/engine/expandGraph'
import { defineStore } from 'pinia'
import { nanoid } from 'nanoid'
import type { Node, Edge, XYPosition } from '@vue-flow/core'
import type { Raw } from 'vue'
import { isCustomNodeTypeId } from '@/registry/nodeTypeIds'
import { useHistoryStore } from './history'
import { useNodesStore } from './nodes'
import * as fileFormat from '@/services/fileFormat'
import type { ControlBinding } from '@/services/input/bindings'
import type { Motion } from '@/services/input/recordMotion'
import { leaveOutDocSecrets, listDocSecrets, type DocSecret } from '@/utils/secretControls'
import { nodeInitialData } from '@/services/nodeMigrations'
import type { ExposedControl } from './ui'
import type { ControlLayout } from '@/utils/controlPanelLayout'
import { freshNodeIds, renameListedNodeIds, renewNodeIds } from '@/utils/renewNodeIds'
import type { NodePreset, Scene } from '@/utils/presets'
import { downloadText, fileSlug } from '@/utils/download'
import { flowStateToDoc, docToFlowState, unimportable, resolveVueFlowType } from '@/services/flowDoc'
// Persistence loads stored nodes through this; it lives with the file conversion now.
export { migrateStoredNode } from '@/services/flowDoc'
import * as subflowOps from './flows/subflowOps'
// Exported from this module before the subflow edits moved out; still reachable here.
export { syncSubflowPorts } from './flows/subflowOps'
import { CODE_DISABLED_KEY, codeKeyOf, isCodeNodeType, needsTrustPrompt, requestImportTrust, summarizeFlowTrust } from '@/services/security/flowTrust'

/** Structured result of an import (back-compat superset of the old shape). */
export interface ImportReport {
  success: boolean
  message: string
  count: number
  /** Nodes upgraded by a `migrate()` during load. */
  migrated?: number
  /** Unknown-type nodes kept as placeholders (preserving data + wires). */
  unknownNodes?: number
  /** Dangling edges dropped (an endpoint did not resolve). */
  droppedEdges?: number
  /** Non-fatal structural problems surfaced during a best-effort import. */
  warnings?: string[]
  /** Ids of the flows this import added (so a caller can open/activate them). */
  flowIds?: string[]
  /** Code (Function/Expression) nodes imported with their code disabled. */
  disabledCode?: number
}

/**
 * What an import does with code-bearing (Function/Expression) nodes:
 * `disable` stamps them `_codeDisabled` so their executor refuses to run the source;
 * `trust` imports them live. Defaults to `disable` — an import is external input.
 */
export type ImportCodePolicy = 'trust' | 'disable'

/** Stamp every code node in the flows as disabled (the "open with code disabled" choice). */
function disableCodeNodes(flows: FlowState[]): number {
  let n = 0
  for (const flow of flows) {
    for (const node of flow.nodes) {
      const type = (node.data as Record<string, unknown> | undefined)?.nodeType
      if (typeof type === 'string' && isCodeNodeType(type)) {
        node.data = { ...node.data, [CODE_DISABLED_KEY]: true }
        n++
      }
    }
  }
  return n
}

/**
 * Write control values into a node of `flow` (the one write path for node data). A user who EDITS a
 * disabled code node's source has seen it: editing re-enables it. Only a real change counts (an
 * editor echoing the same text back must not).
 */
function applyNodeData(flow: FlowState, nodeId: string, data: Record<string, unknown>): void {
  const node = flow.nodes.find((n) => n.id === nodeId)
  if (!node) return
  // A control write may disable code but never re-enable it (only "Enable code", or editing the
  // source, does), and never change what kind of node this is: a control from someone else's flow
  // could otherwise do either past the import trust prompt.
  if (CODE_DISABLED_KEY in data && data[CODE_DISABLED_KEY] !== true) {
    data = { ...data }
    delete data[CODE_DISABLED_KEY]
  }
  if ('nodeType' in data && data.nodeType !== (node.data as Record<string, unknown>)?.nodeType) {
    data = { ...data }
    delete data.nodeType
  }
  const next = { ...node.data, ...data }
  const code = codeKeyOf(next.nodeType)
  if (
    code && CODE_DISABLED_KEY in next && !(CODE_DISABLED_KEY in data) &&
    code in data && data[code] !== (node.data as Record<string, unknown>)?.[code]
  ) {
    delete next[CODE_DISABLED_KEY]
  }
  node.data = next
  flow.updatedAt = new Date()
  flow.dirty = true
}

/**
 * Port definition for subflow inputs/outputs
 */
export interface SubflowPort {
  id: string
  name: string
  type: string // 'number', 'string', 'any', 'texture', 'audio', etc.
  nodeId: string // ID of the SubflowInput/SubflowOutput node inside the subflow
}

/**
 * Export choices: `secrets: 'remove'` leaves passwords, tokens and keys out of the copy (fields
 * empty, credentials cut out of text); `{ keep }` leaves out all but those values (keys from
 * `secretsInExport`); `'keep'` (the default) writes them all.
 */
export interface ExportOptions {
  secrets?: 'keep' | 'remove' | { keep: ReadonlySet<string> }
}

/** Leave secrets out of export documents (copies, not the flow) as `secrets` says. */
function leaveOutSecrets(docs: fileFormat.LatchFlowDoc[], secrets: ExportOptions['secrets']): void {
  if (!secrets || secrets === 'keep') return
  const getDef = useNodesStore().getDefinition
  for (const d of docs) leaveOutDocSecrets(d, getDef, codeKeyOf, secrets === 'remove' ? undefined : secrets.keep)
}

export interface FlowState {
  id: string
  name: string
  description: string
  // `Raw<>` is type-only here (nothing is markRaw'd): it stops Pinia's UnwrapRef from
  // recursing into Vue Flow's Node/Edge generics, which hits TS2589 ("excessively deep")
  // on Vue >= 3.5.4x. A Raw<Node> is still a Node everywhere it's read.
  nodes: Raw<Node>[]
  edges: Raw<Edge>[]
  createdAt: Date
  updatedAt: Date
  dirty: boolean
  // Subflow-specific properties
  isSubflow: boolean
  subflowInputs: SubflowPort[]
  subflowOutputs: SubflowPort[]
  // Icon and category for when used as a node
  icon?: string
  category?: string
  /** Shown as a tab. false = closed but kept in the flow library (undefined = open, older saves). */
  open?: boolean
  /**
   * Keep running while the window is hidden (E10), for flows whose output isn't on screen
   * (MIDI, DMX, CLASP installations). Off by default: hidden flows pause to save power.
   */
  runInBackground?: boolean
  /**
   * This flow's Control Panel (E4): exposed controls and tile layouts, keyed by its node ids.
   * Written by the ui store (persistControlPanel); omitted when empty.
   */
  controlPanel?: FlowControlPanel
  /** Node presets (2.3), by node type. Omitted when none. */
  presets?: Record<string, NodePreset[]>
  /** Scenes (2.3): snapshots of the exposed controls. Omitted when none. */
  scenes?: Scene[]
  /** MIDI and key mappings (2.4): knobs, pads and keys bound to controls. Omitted when none. */
  bindings?: ControlBinding[]
  /** Recorded control motion (8.3), played through the override layer (stores/motions.ts). */
  motions?: Motion[]
}

export interface FlowControlPanel {
  exposed: ExposedControl[]
  layout: ControlLayout[]
}

/**
 * An imported flow's nodes keep their ids unless one is already open (or appears twice in the
 * import): then every imported node gets a new one (renewNodeIds), so a copy shares no Control
 * Panel, scenes, bindings, motions or running state with the original (audit 2026-12-03 #16).
 */
function renewCollidingNodeIds(imported: FlowState[], open: readonly FlowState[]): void {
  const seen = new Set(open.flatMap((f) => f.nodes.map((n) => n.id)))
  let collides = false
  for (const f of imported) {
    for (const n of f.nodes) {
      if (seen.has(n.id)) collides = true
      seen.add(n.id)
    }
  }
  if (!collides) return
  // Each flow its own new ids (a file could hold one id in two flows); Watch lists see them all.
  const maps = imported.map(freshNodeIds)
  const named = new Map<string, string>()
  for (const m of maps) for (const [from, to] of m) if (!named.has(from)) named.set(from, to)
  imported.forEach((f, i) => renewNodeIds(f, maps[i], named))
}

interface FlowsStoreState {
  flows: FlowState[]
  activeFlowId: string | null
  /**
   * Subflow navigation (SUBFLOW_REBUILD_SPEC §5): the flows entered on the way into the active
   * subflow, outermost first (the breadcrumb). Not saved; any other switch of flow clears it.
   */
  editStack: string[]
  /** The subflow that path leads to: if another flow became active some other way, the path is stale. */
  editTarget: string | null
}

export const useFlowsStore = defineStore('flows', {
  state: (): FlowsStoreState => ({
    flows: [],
    activeFlowId: null,
    editStack: [],
    editTarget: null,
  }),

  getters: {
    activeFlow: (state): FlowState | null => {
      return state.flows.find((f) => f.id === state.activeFlowId) ?? null
    },

    activeNodes(): Node[] {
      return this.activeFlow?.nodes ?? []
    },

    activeEdges(): Edge[] {
      return this.activeFlow?.edges ?? []
    },

    flowList: (state): FlowState[] => {
      return state.flows
    },

    /** Any flow with unsaved changes (the header's Save saves them all; closing the tab warns). */
    hasUnsavedChanges(): boolean {
      return this.flows.some((f) => f.dirty)
    },

    getFlowById: (state) => (id: string): FlowState | undefined => {
      return state.flows.find((f) => f.id === id)
    },

    /**
     * Changes whenever a subflow's ports or any instance's choice of subflow change: what
     * `syncSubflowInstances` depends on (App watches it).
     */
    subflowPortsSignature: (state): string => {
      const parts: string[] = []
      for (const f of state.flows) {
        if (f.isSubflow) {
          parts.push(`${f.id}=${JSON.stringify([f.subflowInputs, f.subflowOutputs])}`)
          // The port nodes are what the ports come from (adding, renaming or deleting one inside).
          for (const n of f.nodes) {
            const t = n.data?.nodeType
            if (t === 'subflow-input' || t === 'subflow-output') parts.push(`${f.id}:${n.id}:${t}:${String(n.data.portId ?? '')}:${String(n.data.portName ?? '')}:${String(n.data.portType ?? '')}:${String(n.data.defaultValue ?? '')}`)
          }
        }
        for (const n of f.nodes) if (hostsSubflow(n.data?.nodeType)) parts.push(`${f.id}/${n.id}>${String(n.data?.subflowId ?? '')}`)
      }
      return parts.join('|')
    },

    /**
     * Get all subflows (flows that can be used as nodes)
     */
    subflows: (state): FlowState[] => {
      return state.flows.filter((f) => f.isSubflow)
    },

    /**
     * Get all main flows (not subflows)
     */
    mainFlows: (state): FlowState[] => {
      return state.flows.filter((f) => !f.isSubflow)
    },

    /** The breadcrumb into the active subflow ([] unless it was reached by stepping in). */
    editPath: (state): string[] => (state.editTarget && state.editTarget === state.activeFlowId ? state.editStack : []),

    /** Main flows shown as tabs (closed flows stay in the library). */
    openFlows: (state): FlowState[] => {
      return state.flows.filter((f) => !f.isSubflow && f.open !== false)
    },
  },

  actions: {
    createFlow(name: string = 'Untitled Flow', isSubflow: boolean = false): FlowState {
      const now = new Date()
      const flow: FlowState = {
        id: nanoid(),
        name,
        description: '',
        nodes: [],
        edges: [],
        createdAt: now,
        updatedAt: now,
        dirty: false,
        isSubflow,
        subflowInputs: [],
        subflowOutputs: [],
        icon: isSubflow ? 'box' : undefined,
        category: isSubflow ? 'subflows' : undefined,
      }
      this.flows.push(flow)
      this.activeFlowId = flow.id
      return flow
    },

    /**
     * Create a new empty subflow
     */
    createSubflow(name: string = 'New Subflow'): FlowState {
      return this.createFlow(name, true)
    },

    deleteFlow(flowId: string) {
      const index = this.flows.findIndex((f) => f.id === flowId)
      if (index !== -1) {
        this.flows.splice(index, 1)
        if (this.activeFlowId === flowId) {
          this.activeFlowId = this.flows[0]?.id ?? null
        }
        // Free the deleted flow's undo/redo snapshots (can be several MB each).
        useHistoryStore().clearHistory(flowId)
      }
    },

    setActiveFlow(flowId: string) {
      const flow = this.flows.find((f) => f.id === flowId)
      if (flow) {
        if (flow.open === false) flow.open = true
        this.activeFlowId = flowId
        this.healNodeTypes(flow)
        this.editStack = [] // any switch but entering/leaving a subflow starts a new path
      }
    },

    /** Step into a subflow from the active flow (Ctrl+E, double-click): the breadcrumb grows. */
    enterSubflow(subflowId: string): boolean {
      const sub = this.flows.find((f) => f.id === subflowId && f.isSubflow)
      const from = this.activeFlowId
      if (!sub || !from || from === subflowId) return false
      const stack = [...this.editPath, from]
      this.setActiveFlow(subflowId)
      this.editStack = stack
      this.editTarget = subflowId
      return true
    },

    /**
     * Step back out: to the breadcrumb entry at `index` (default: one level up). With no path (a
     * subflow opened from the library), back to the first open flow.
     */
    exitSubflow(index?: number): void {
      const stack = this.editPath
      const at = index ?? stack.length - 1
      const target = stack[at] ?? this.openFlows[0]?.id
      if (!target) return
      const rest = stack.slice(0, Math.max(0, at))
      this.setActiveFlow(target)
      this.editStack = rest
      this.editTarget = rest.length ? target : null
    },

    /** Open a library flow as a tab and switch to it. */
    openFlow(flowId: string) {
      this.setActiveFlow(flowId)
    },

    /**
     * Close a flow's tab without deleting it (it stays in the flow library). Closing the active tab
     * switches to the next open one; closing the last tab opens a fresh Untitled flow so the canvas
     * is never empty-handed. Returns the ids whose `open` state changed or were created (to persist).
     */
    closeFlow(flowId: string): string[] {
      const flow = this.flows.find((f) => f.id === flowId)
      if (!flow || flow.isSubflow) return []
      const tabs = this.openFlows
      const idx = tabs.findIndex((f) => f.id === flowId)
      flow.open = false
      const changed = [flowId]
      if (this.activeFlowId === flowId) {
        const next = tabs[idx + 1] ?? tabs[idx - 1]
        if (next && next.id !== flowId) this.activeFlowId = next.id
        else changed.push(this.createFlow('Untitled Flow').id)
      }
      return changed
    },

    /** Download one flow as a `.latch.json` file (the format Import and Paste read). */
    exportFlowFile(flowId: string, opts: ExportOptions = {}): void {
      const flow = this.flows.find((f) => f.id === flowId)
      if (!flow) return
      downloadText(this.exportFlow(flowId, opts), `${fileSlug(flow.name)}.latch.json`, 'application/json')
    },

    /**
     * Heal nodes whose custom-component Vue Flow `type` was lost — e.g. a node added
     * before its component was registered, then persisted with type 'custom'/'default'.
     * Without this they'd render as a generic BaseNode (no custom UI, no resize).
     */
    healNodeTypes(flow: FlowState) {
      for (const node of flow.nodes) {
        const nt = (node.data as Record<string, unknown> | undefined)?.nodeType as string | undefined
        if (nt && isCustomNodeTypeId(nt) && node.type !== nt) {
          node.type = nt
        }
      }
    },

    /** Keep a flow running while the window is hidden (see FlowState.runInBackground). */
    setRunInBackground(flowId: string, on: boolean) {
      const flow = this.flows.find((f) => f.id === flowId)
      if (!flow || (flow.runInBackground ?? false) === on) return
      flow.runInBackground = on || undefined
      flow.updatedAt = new Date()
      flow.dirty = true
    },

    renameFlow(flowId: string, name: string) {
      const flow = this.flows.find((f) => f.id === flowId)
      if (flow) {
        flow.name = name
        flow.updatedAt = new Date()
        flow.dirty = true
      }
    },

    /**
     * Copy a flow with fresh node/edge ids. `onRemap` receives old→new node ids so the
     * caller can carry over per-node UI state (e.g. uiStore.cloneControlPanelForNodes) —
     * passed in rather than imported to keep this store free of a ui-store cycle.
     */
    duplicateFlow(flowId: string, onRemap?: (idMap: ReadonlyMap<string, string>) => void): FlowState | null {
      const source = this.flows.find((f) => f.id === flowId)
      if (!source) return null

      // Fresh node/edge ids: node ids key executor state, Control Panel tiles and exposed
      // controls, so a copy that reused them shared all of that with the original.
      const idMap = new Map<string, string>()
      for (const n of source.nodes) idMap.set(n.id, nanoid())
      const nodes: Node[] = JSON.parse(JSON.stringify(source.nodes)).map((n: Node) => renameListedNodeIds({ ...n, id: idMap.get(n.id)! }, idMap))
      const edges: Edge[] = JSON.parse(JSON.stringify(source.edges)).map((e: Edge) => {
        const sourceId = idMap.get(e.source) ?? e.source
        const targetId = idMap.get(e.target) ?? e.target
        return { ...e, id: nanoid(), source: sourceId, target: targetId }
      })
      const remapPorts = (ports: SubflowPort[]) =>
        (JSON.parse(JSON.stringify(ports)) as SubflowPort[]).map((p) => ({ ...p, nodeId: idMap.get(p.nodeId) ?? p.nodeId }))

      const now = new Date()
      const flow: FlowState = {
        id: nanoid(),
        name: `${source.name} (Copy)`,
        description: source.description,
        nodes,
        edges,
        createdAt: now,
        updatedAt: now,
        dirty: false,
        isSubflow: source.isSubflow,
        subflowInputs: remapPorts(source.subflowInputs),
        subflowOutputs: remapPorts(source.subflowOutputs),
        icon: source.icon,
        category: source.category,
      }
      // Mappings, presets and scenes come along, pointed at the copy's nodes.
      const bindings = source.bindings?.filter((b) => idMap.has(b.nodeId))
        .map((b) => ({ ...JSON.parse(JSON.stringify(b)), id: nanoid(8), nodeId: idMap.get(b.nodeId)! }) as ControlBinding)
      if (bindings?.length) flow.bindings = bindings
      const motions = source.motions?.filter((m) => idMap.has(m.nodeId))
        .map((m) => ({ ...JSON.parse(JSON.stringify(m)), id: nanoid(8), nodeId: idMap.get(m.nodeId)! }) as Motion)
      if (motions?.length) flow.motions = motions
      if (source.presets && Object.keys(source.presets).length) flow.presets = JSON.parse(JSON.stringify(source.presets))
      if (source.scenes?.length) {
        flow.scenes = (JSON.parse(JSON.stringify(source.scenes)) as Scene[]).map((sc) => ({
          ...sc,
          values: Object.fromEntries(Object.entries(sc.values).filter(([id]) => idMap.has(id)).map(([id, row]) => [idMap.get(id)!, row])),
        }))
      }
      this.flows.push(flow)
      onRemap?.(idMap)
      return flow
    },

    // Node operations
    addNode(
      nodeType: string,
      position: XYPosition,
      data: Record<string, unknown> = {}
    ): Node | null {
      if (!this.activeFlow) return null

      // Nodes with a dedicated custom component render with it; others use BaseNode.
      const vueFlowType = resolveVueFlowType(nodeType)

      const node: Node = {
        id: nanoid(),
        type: vueFlowType,
        position,
        // Accessible name for the Vue Flow node wrapper (it has no fallback);
        // consumed by the canvas keyboard-navigation announcements and AT.
        ariaLabel: `${(data.label as string) || nodeType} node`,
        data: {
          ...nodeInitialData(nodeType),
          ...data,
          nodeType,
        },
      }

      this.activeFlow.nodes.push(node)
      this.activeFlow.updatedAt = new Date()
      this.activeFlow.dirty = true
      return node
    },

    removeNode(nodeId: string) {
      if (!this.activeFlow) return

      // Remove the node
      this.activeFlow.nodes = this.activeFlow.nodes.filter((n) => n.id !== nodeId)

      // Remove connected edges
      this.activeFlow.edges = this.activeFlow.edges.filter(
        (e) => e.source !== nodeId && e.target !== nodeId
      )

      this.activeFlow.updatedAt = new Date()
      this.activeFlow.dirty = true
    },

    removeNodes(nodeIds: string[]) {
      if (!this.activeFlow) return

      const idsSet = new Set(nodeIds)
      this.activeFlow.nodes = this.activeFlow.nodes.filter((n) => !idsSet.has(n.id))
      this.activeFlow.edges = this.activeFlow.edges.filter(
        (e) => !idsSet.has(e.source) && !idsSet.has(e.target)
      )

      this.activeFlow.updatedAt = new Date()
      this.activeFlow.dirty = true
    },

    updateNodePosition(nodeId: string, position: XYPosition) {
      if (!this.activeFlow) return

      const node = this.activeFlow.nodes.find((n) => n.id === nodeId)
      if (node) {
        node.position = position
        // Don't mark dirty for position changes (too frequent)
      }
    },

    updateNodeData(nodeId: string, data: Record<string, unknown>) {
      if (this.activeFlow) applyNodeData(this.activeFlow, nodeId, data)
    },

    /** updateNodeData for a node in any flow (the engine writing back to a node inside a subflow). */
    updateNodeDataInFlow(flowId: string, nodeId: string, data: Record<string, unknown>) {
      const flow = this.flows.find((f) => f.id === flowId)
      if (flow) applyNodeData(flow, nodeId, data)
    },

    /**
     * Update dynamic input ports for a node (used by shader nodes)
     * These ports are stored in node.data._dynamicInputs and merged with
     * static definition ports by BaseNode.vue
     */
    updateNodeDynamicInputs(
      nodeId: string,
      dynamicInputs: Array<{ id: string; type: string; label: string; default?: unknown }>
    ) {
      if (!this.activeFlow) return

      const node = this.activeFlow.nodes.find((n) => n.id === nodeId)
      if (node) {
        node.data = {
          ...node.data,
          _dynamicInputs: dynamicInputs,
        }
        this.activeFlow.updatedAt = new Date()
        this.activeFlow.dirty = true
      }
    },

    /**
     * Update dynamic controls for a node (used by shader nodes)
     * These controls are stored in node.data._dynamicControls
     */
    updateNodeDynamicControls(
      nodeId: string,
      dynamicControls: Array<{
        id: string
        type: string
        label: string
        default: unknown
        props?: Record<string, unknown>
      }>
    ) {
      if (!this.activeFlow) return

      const node = this.activeFlow.nodes.find((n) => n.id === nodeId)
      if (node) {
        node.data = {
          ...node.data,
          _dynamicControls: dynamicControls,
        }
        this.activeFlow.updatedAt = new Date()
        this.activeFlow.dirty = true
      }
    },

    /**
     * Get a node by ID from the active flow
     */
    getNode(nodeId: string): Node | null {
      if (!this.activeFlow) return null
      return this.activeFlow.nodes.find((n) => n.id === nodeId) ?? null
    },

    // Edge operations
    addEdge(
      sourceNode: string,
      sourceHandle: string,
      targetNode: string,
      targetHandle: string
    ): Edge | null {
      if (!this.activeFlow) return null

      // Check if connection already exists
      const exists = this.activeFlow.edges.some(
        (e) =>
          e.source === sourceNode &&
          e.sourceHandle === sourceHandle &&
          e.target === targetNode &&
          e.targetHandle === targetHandle
      )

      if (exists) return null

      const edge: Edge = {
        id: nanoid(),
        source: sourceNode,
        sourceHandle,
        target: targetNode,
        targetHandle,
      }

      this.activeFlow.edges.push(edge)
      this.activeFlow.updatedAt = new Date()
      this.activeFlow.dirty = true
      return edge
    },

    removeEdge(edgeId: string) {
      if (!this.activeFlow) return

      this.activeFlow.edges = this.activeFlow.edges.filter((e) => e.id !== edgeId)
      subflowOps.forgetPrunedWires(this.activeFlow.id, new Set([edgeId]))
      this.activeFlow.updatedAt = new Date()
      this.activeFlow.dirty = true
    },

    removeEdges(edgeIds: string[]) {
      if (!this.activeFlow || edgeIds.length === 0) return

      const idsSet = new Set(edgeIds)
      this.activeFlow.edges = this.activeFlow.edges.filter((e) => !idsSet.has(e.id))
      subflowOps.forgetPrunedWires(this.activeFlow.id, idsSet)
      this.activeFlow.updatedAt = new Date()
      this.activeFlow.dirty = true
    },

    /**
     * Clone a set of nodes plus the edges *between* them into the active flow
     * with fresh ids, preserving the internal wiring. Used by copy/paste,
     * duplicate, and snippet insertion — all of which previously dropped edges.
     *
     * Each node's `data` should already carry whatever the caller wants on the
     * clone (label/definition/nodeType/control values). Only edges whose BOTH
     * endpoints are in `nodes` are recreated; edges crossing the selection
     * boundary are intentionally dropped. `offset` is added to every position.
     * Returns the new node/edge ids (node ids in input order).
     */
    insertSubgraph(
      nodes: Array<{ id: string; nodeType: string; position: XYPosition; data?: Record<string, unknown> }>,
      edges: Array<{ source: string; sourceHandle?: string | null; target: string; targetHandle?: string | null }>,
      offset: XYPosition = { x: 0, y: 0 }
    ): { nodeIds: string[]; edgeIds: string[] } {
      if (!this.activeFlow) return { nodeIds: [], edgeIds: [] }

      const idMap = new Map<string, string>() // original id -> freshly created id
      const nodeIds: string[] = []
      for (const n of nodes) {
        const created = this.addNode(
          n.nodeType,
          { x: n.position.x + offset.x, y: n.position.y + offset.y },
          { ...(n.data ?? {}) }
        )
        if (created) {
          idMap.set(n.id, created.id)
          nodeIds.push(created.id)
        }
      }

      const edgeIds: string[] = []
      for (const e of edges) {
        const newSource = idMap.get(e.source)
        const newTarget = idMap.get(e.target)
        // Only re-wire edges whose endpoints both made it into the clone.
        if (!newSource || !newTarget) continue
        const created = this.addEdge(
          newSource,
          e.sourceHandle ?? '',
          newTarget,
          e.targetHandle ?? ''
        )
        if (created) edgeIds.push(created.id)
      }

      return { nodeIds, edgeIds }
    },

    /**
     * Capture a set of the active flow's nodes plus the edges *between* them as
     * a portable payload (for copy/paste and duplicate). Edges that cross the
     * selection boundary are excluded — only fully-internal wiring travels with
     * the selection. Positions are absolute; the caller applies any offset.
     *
     * This is the capture half of the copy/paste/duplicate flow; pairing it with
     * `insertSubgraph` round-trips a selection while preserving its wires.
     */
    serializeSelection(nodeIds: string[]): {
      nodes: Array<{ id: string; nodeType: string; position: XYPosition; data: Record<string, unknown> }>
      edges: Array<{ source: string; sourceHandle?: string | null; target: string; targetHandle?: string | null }>
    } {
      if (!this.activeFlow) return { nodes: [], edges: [] }

      const idSet = new Set(nodeIds)
      const nodes = this.activeFlow.nodes
        .filter((n) => idSet.has(n.id))
        .map((n) => ({
          id: n.id,
          nodeType: n.data?.nodeType as string,
          position: { x: n.position.x, y: n.position.y },
          data: { ...n.data },
        }))
      const edges = this.activeFlow.edges
        .filter((e) => idSet.has(e.source) && idSet.has(e.target))
        .map((e) => ({
          source: e.source,
          sourceHandle: e.sourceHandle,
          target: e.target,
          targetHandle: e.targetHandle,
        }))

      return { nodes, edges }
    },

    // Sync with Vue Flow
    setNodes(nodes: Node[]) {
      if (!this.activeFlow) return
      this.activeFlow.nodes = nodes
    },

    setEdges(edges: Edge[]) {
      if (!this.activeFlow) return
      this.activeFlow.edges = edges
    },

    // Save state
    markSaved() {
      if (this.activeFlow) {
        this.activeFlow.dirty = false
      }
    },

    /**
     * Clear the dirty flag on a SPECIFIC flow. The persistence layer saves
     * asynchronously, so clearing the *active* flow (markSaved) could clear the
     * wrong flow's dirty if the user switched flows mid-save — losing the new
     * flow's edits. Clear the flow that was actually persisted instead.
     */
    markFlowSaved(flowId: string) {
      const flow = this.flows.find((f) => f.id === flowId)
      if (flow) flow.dirty = false
    },

    /**
     * Mark the active flow dirty. Used where a mutation otherwise skips dirty —
     * notably node dragging (`updateNodePosition` intentionally skips it to avoid
     * per-frame churn), which must still trigger autosave on drag stop.
     */
    markDirty() {
      if (this.activeFlow) {
        this.activeFlow.dirty = true
        this.activeFlow.updatedAt = new Date()
      }
    },

    // Serialization — writes the `.latch` v2 format (FILE_FORMAT_SPEC). Legacy
    // v1.0 / v1.0.0 files remain readable via migrateToExport on import.
    /**
     * One flow as a file. A flow that uses subflows is written with them (every subflow it reaches,
     * nested ones too) as a multi-flow file, so it runs where it's opened; any other flow is a
     * single document, as before.
     */
    exportFlow(flowId?: string, opts: ExportOptions = {}): string {
      const flow = flowId ? this.flows.find((f) => f.id === flowId) : this.activeFlow
      if (!flow) return '{}'
      const getDef = useNodesStore().getDefinition
      const subflows = this.subflowsUsedBy(flow)
      const docs = [flow, ...subflows].map((f) => flowStateToDoc(f, getDef))
      // Left out: blank, so whoever opens it types their own (the docs are copies, not the flow).
      leaveOutSecrets(docs, opts.secrets)
      if (!subflows.length) return fileFormat.serializeDocument(docs[0])
      return fileFormat.serializeExport({
        format: fileFormat.FORMAT,
        formatVersion: fileFormat.FORMAT_VERSION,
        activeFlowId: flow.id,
        exportedFlows: docs,
      })
    },

    /**
     * The values holding secrets (passwords, tokens, keys, credentials in text) that an export of
     * this flow, with its subflows, or of every flow (`null`) would carry.
     */
    secretsInExport(flowId: string | null): DocSecret[] {
      const getDef = useNodesStore().getDefinition
      const flow = flowId ? this.flows.find((f) => f.id === flowId) : undefined
      if (flowId && !flow) return []
      const all = flow ? [flow, ...this.subflowsUsedBy(flow)] : this.flows
      return all.flatMap((f) => listDocSecrets(flowStateToDoc(f, getDef), getDef, codeKeyOf))
    },

    /** The subflows a flow runs, nested ones included (each once; never the flow itself). */
    subflowsUsedBy(flow: FlowState): FlowState[] {
      const found = new Map<string, FlowState>()
      const visit = (f: FlowState) => {
        for (const n of f.nodes) {
          const id = hostsSubflow(n.data?.nodeType) ? n.data?.subflowId : undefined
          if (typeof id !== 'string' || id === flow.id || found.has(id)) continue
          const sub = this.flows.find((x) => x.id === id && x.isSubflow)
          if (!sub) continue
          found.set(id, sub)
          visit(sub)
        }
      }
      visit(flow)
      return [...found.values()]
    },

    importFlow(json: string, options: { codePolicy?: ImportCodePolicy } = {}): FlowState | null {
      try {
        const raw = JSON.parse(json)
        if (!fileFormat.looksLikeLatchFile(raw)) {
          console.error('Failed to import flow: not a LATCH flow file')
          return null
        }
        const exported = fileFormat.migrateToExport(raw)
        const doc = exported.exportedFlows[0]
        if (!doc) return null
        const getDef = useNodesStore().getDefinition
        const broken = unimportable(doc, getDef)
        if (broken) {
          console.error(`Failed to import flow: ${broken}`)
          return null
        }
        const { flow } = docToFlowState(doc, getDef)
        if ((options.codePolicy ?? 'disable') === 'disable') disableCodeNodes([flow])
        flow.id = nanoid() // single-flow import always gets a fresh id
        renewCollidingNodeIds([flow], this.flows)
        flow.dirty = true
        this.flows.push(flow)
        this.activeFlowId = flow.id
        return flow
      } catch (e) {
        console.error('Failed to import flow:', e)
        return null
      }
    },

    // =========================================================================
    // Subflow Operations
    // =========================================================================

    /** Add an input port to a subflow (and its Subflow Input node). */
    addSubflowInput(flowId: string, name: string, type: string = 'any'): SubflowPort | null {
      const flow = this.flows.find((f) => f.id === flowId)
      return flow?.isSubflow ? subflowOps.addSubflowPort(flow, 'input', name, type) : null
    },

    /** Add an output port to a subflow (and its Subflow Output node). */
    addSubflowOutput(flowId: string, name: string, type: string = 'any'): SubflowPort | null {
      const flow = this.flows.find((f) => f.id === flowId)
      return flow?.isSubflow ? subflowOps.addSubflowPort(flow, 'output', name, type) : null
    },

    /** Remove a subflow port (and its associated node). */
    removeSubflowPort(flowId: string, portId: string, isInput: boolean) {
      const flow = this.flows.find((f) => f.id === flowId)
      if (flow) subflowOps.removeSubflowPort(flow, portId, isInput)
    },

    /** Update a subflow port's name or type. */
    updateSubflowPort(flowId: string, portId: string, updates: { name?: string; type?: string }) {
      const flow = this.flows.find((f) => f.id === flowId)
      if (flow) subflowOps.updateSubflowPort(flow, portId, updates)
    },

    /** Give every subflow instance its subflow's ports and drop wires to ports it lost (subflowOps). */
    syncSubflowInstances(): { updated: number; pruned: number } {
      const nodes = useNodesStore()
      return subflowOps.syncSubflowInstances(this.flows, (t) => nodes.getDefinition(t))
    },

    /**
     * Create a subflow from selected nodes in the active flow
     * Returns the new subflow and replaces selected nodes with a subflow instance
     */
    createSubflowFromSelection(
      nodeIds: string[],
      name: string = 'New Subflow'
    ): { subflow: FlowState; instanceNodeId: string } | null {
      if (!this.activeFlow || nodeIds.length === 0) return null
      const sourceFlow = this.activeFlow
      const made = subflowOps.groupIntoSubflow(sourceFlow, nodeIds, name, () => this.createSubflow(name), useNodesStore().getDefinition)
      if (!made) return null
      // The instance's ports, typed, straight away.
      this.syncSubflowInstances()
      // Switch back to source flow
      this.activeFlowId = sourceFlow.id
      return made
    },

    /**
     * Convert a subflow back to its constituent nodes (unpack/explode)
     */
    unpackSubflowInstance(instanceNodeId: string): string[] | null {
      if (!this.activeFlow) return null
      return subflowOps.unpackInstance(this.activeFlow, this.flows, instanceNodeId, (type, position, data) => this.addNode(type, position, data))
    },

    /**
     * Export all flows to a JSON file and trigger download
     */
    exportAllFlows(opts: ExportOptions = {}): void {
      const getDef = useNodesStore().getDefinition
      const docs = this.flows.map((flow) => flowStateToDoc(flow, getDef))
      leaveOutSecrets(docs, opts.secrets)
      const json = fileFormat.serializeExport({
        format: fileFormat.FORMAT,
        formatVersion: fileFormat.FORMAT_VERSION,
        activeFlowId: this.activeFlowId ?? undefined,
        exportedFlows: docs,
      })
      downloadText(json, `latch-project-${new Date().toISOString().split('T')[0]}.json`, 'application/json')

      console.log(`[Flows] Exported ${this.flows.length} flows`)
    },

    /**
     * Import flows from a JSON file
     */
    importFlows(
      jsonString: string,
      options: { replace?: boolean; codePolicy?: ImportCodePolicy } = {}
    ): ImportReport {
      try {
        const raw = JSON.parse(jsonString)
        if (!fileFormat.looksLikeLatchFile(raw)) {
          return { success: false, message: 'Invalid file: not a LATCH flow', count: 0 }
        }
        const exported = fileFormat.migrateToExport(raw)
        if (exported.exportedFlows.length === 0) {
          return { success: false, message: 'Invalid file: no flows found', count: 0 }
        }

        const getDef = useNodesStore().getDefinition
        for (const doc of exported.exportedFlows) {
          const broken = unimportable(doc, getDef)
          if (broken) return { success: false, message: `Can't import this file: ${broken}`, count: 0 }
        }
        const results = exported.exportedFlows.map((doc) => docToFlowState(doc, getDef))
        const importedFlows = results.map((r) => r.flow)
        const disabledCode =
          (options.codePolicy ?? 'disable') === 'disable' ? disableCodeNodes(importedFlows) : 0

        // Dirty until written: Save and autosave write only flows with unsaved changes.
        for (const f of importedFlows) { f.open = true; f.dirty = true }
        if (options.replace) {
          this.flows = importedFlows
        } else {
          // Merge: add imported flows, re-id duplicates.
          renewCollidingNodeIds(importedFlows, this.flows)
          const open = new Set(this.flows.map((f) => f.id))
          const taken = new Set(open)
          const newId = new Map<string, string>()
          for (const flow of importedFlows) {
            if (taken.has(flow.id)) {
              const id = nanoid()
              // What the file means by an id it shares with an open flow is its own copy. An id the
              // file holds twice keeps meaning its first flow, so only the first clash is recorded.
              if (open.has(flow.id) && !newId.has(flow.id)) newId.set(flow.id, id)
              flow.id = id
              flow.name = `${flow.name} (imported)`
            }
            taken.add(flow.id)
            this.flows.push(flow)
          }
          if (exported.activeFlowId && newId.has(exported.activeFlowId)) exported.activeFlowId = newId.get(exported.activeFlowId)!
          // Subflow nodes in the file run the file's subflows, under their new ids.
          if (newId.size) {
            for (const flow of importedFlows) {
              for (const n of flow.nodes) {
                const id = hostsSubflow(n.data?.nodeType) ? newId.get(n.data?.subflowId as string) : undefined
                if (id) n.data = { ...n.data, subflowId: id }
              }
            }
          }
        }

        // Set active flow if specified and present.
        if (exported.activeFlowId && this.flows.some((f) => f.id === exported.activeFlowId)) {
          this.activeFlowId = exported.activeFlowId
        } else if (this.flows.length > 0 && !this.activeFlowId) {
          this.activeFlowId = this.flows[0].id
        }

        const totals = results.reduce(
          (a, r) => ({ migrated: a.migrated + r.migrated, unknown: a.unknown + r.unknownNodes, dropped: a.dropped + r.droppedEdges }),
          { migrated: 0, unknown: 0, dropped: 0 }
        )
        const warnings = results.flatMap((r) => r.errors)
        const nodeCount = importedFlows.reduce((a, f) => a + f.nodes.length, 0)
        const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
        const parts = [`Imported ${plural(importedFlows.length, 'flow')} (${plural(nodeCount, 'node')})`]
        if (totals.migrated) parts.push(`migrated ${plural(totals.migrated, 'node')}`)
        if (totals.unknown) parts.push(`${plural(totals.unknown, 'unknown node')} kept as ${totals.unknown === 1 ? 'a placeholder' : 'placeholders'}`)
        if (totals.dropped) parts.push(`dropped ${plural(totals.dropped, 'dangling edge')}`)
        if (disabledCode) parts.push(`${plural(disabledCode, 'code node')} disabled until you enable ${disabledCode === 1 ? 'it' : 'them'}`)
        if (warnings.length) parts.push(`${plural(warnings.length, 'warning')}`)

        console.log(`[Flows] ${parts.join(', ')}`)
        if (warnings.length) console.warn('[Flows] Import warnings:', warnings)
        return {
          success: true,
          message: parts.join(', '),
          count: importedFlows.length,
          flowIds: importedFlows.map((f) => f.id),
          migrated: totals.migrated,
          unknownNodes: totals.unknown,
          droppedEdges: totals.dropped,
          ...(disabledCode ? { disabledCode } : {}),
          ...(warnings.length ? { warnings } : {}),
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        console.error('[Flows] Import failed:', message)
        return { success: false, message: `Import failed: ${message}`, count: 0 }
      }
    },

    /**
     * Load sample flow from public folder
     */
    async loadSampleFlow(): Promise<boolean> {
      try {
        const response = await fetch('./sample-flow.json')
        if (!response.ok) {
          console.warn('[Flows] Sample flow not found')
          return false
        }

        const text = await response.text()
        // The bundled sample is first-party (shipped with the app), not external input.
        const result = this.importFlows(text, { replace: true, codePolicy: 'trust' })

        if (result.success) {
          console.log('[Flows] Loaded sample flow')
          for (const flow of this.flows) {
            flow.dirty = true
          }
          return true
        }

        return false
      } catch (error) {
        console.warn('[Flows] Failed to load sample flow:', error)
        return false
      }
    },

    /**
     * Load sample flow from public folder for first-time users
     * Only loads if this is the first visit (checks localStorage)
     */
    async loadSampleFlowIfFirstVisit(): Promise<boolean> {
      const FIRST_VISIT_KEY = 'latch_has_visited'

      if (localStorage.getItem(FIRST_VISIT_KEY)) {
        return false
      }

      const loaded = await this.loadSampleFlow()
      if (loaded) {
        localStorage.setItem(FIRST_VISIT_KEY, 'true')
        console.log('[Flows] Loaded sample flow for first-time user')
      }
      return loaded
    },

    /** Why this flow JSON can't be imported (a structural problem validation finds), or null. */
    whyNotImportable(jsonString: string): string | null {
      try {
        const raw = JSON.parse(jsonString)
        if (!fileFormat.looksLikeLatchFile(raw)) return null // importFlows reports that itself
        const getDef = useNodesStore().getDefinition
        for (const doc of fileFormat.migrateToExport(raw).exportedFlows) {
          const broken = unimportable(doc, getDef)
          if (broken) return broken
        }
      } catch {
        return null
      }
      return null
    },

    /**
     * Import EXTERNAL flow JSON (a file the user picked / dropped) behind the trust prompt.
     * When the file carries executable code (Function/Expression nodes) the user is shown
     * what it contains and chooses: open with code disabled (default), trust and run, or
     * cancel. Files without code import silently. See services/security/flowTrust.ts.
     */
    async importFlowsWithTrustPrompt(
      jsonString: string,
      options: { replace?: boolean } = {}
    ): Promise<ImportReport> {
      // A file that can't be imported is refused before anyone is asked to trust it.
      const problem = this.whyNotImportable(jsonString)
      if (problem) return { success: false, message: `Can't import this file: ${problem}`, count: 0 }
      let docs: fileFormat.LatchFlowDoc[] = []
      try {
        const raw = JSON.parse(jsonString)
        if (fileFormat.looksLikeLatchFile(raw)) docs = fileFormat.migrateToExport(raw).exportedFlows
      } catch {
        // Malformed input: fall through — importFlows produces the proper error report.
      }
      const summary = summarizeFlowTrust(docs, useNodesStore().getDefinition)
      // Fail closed: with no prompt shown the policy is still 'disable' — a no-op when the file
      // truly has no code nodes, and a backstop for anything the summary failed to see.
      let codePolicy: ImportCodePolicy = 'disable'
      if (needsTrustPrompt(summary)) {
        const decision = await requestImportTrust(summary)
        if (decision === 'cancel') return { success: false, message: 'Import cancelled', count: 0 }
        codePolicy = decision
      }
      return this.importFlows(jsonString, { ...options, codePolicy })
    },

    /**
     * Re-enable a code node that was imported with its code disabled (an explicit user
     * action — the Function node's "Enable code" button).
     */
    enableNodeCode(nodeId: string) {
      for (const flow of this.flows) {
        const node = flow.nodes.find((n) => n.id === nodeId)
        if (node && CODE_DISABLED_KEY in ((node.data as Record<string, unknown>) ?? {})) {
          const data = { ...node.data }
          delete data[CODE_DISABLED_KEY]
          node.data = data
          flow.updatedAt = new Date()
          flow.dirty = true
          return true
        }
      }
      return false
    },

    /**
     * Trigger file picker for import
     */
    async promptImport(options: { replace?: boolean } = {}): Promise<ImportReport> {
      return new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.json'

        input.onchange = async (e) => {
          const file = (e.target as HTMLInputElement).files?.[0]
          if (!file) {
            resolve({ success: false, message: 'No file selected', count: 0 })
            return
          }

          try {
            const text = await file.text()
            resolve(await this.importFlowsWithTrustPrompt(text, options))
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error'
            resolve({ success: false, message: `Failed to read file: ${message}`, count: 0 })
          }
        }

        input.oncancel = () => {
          resolve({ success: false, message: 'Import cancelled', count: 0 })
        }

        input.click()
      })
    },
  },
})
