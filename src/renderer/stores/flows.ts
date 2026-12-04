import { hostsSubflow } from '@/engine/expandGraph'
import { defineStore } from 'pinia'
import { nanoid } from 'nanoid'
import type { Node, Edge, XYPosition } from '@vue-flow/core'
import type { Raw } from 'vue'
import { isCustomNodeTypeId } from '@/registry/nodeTypeIds'
import { useHistoryStore } from './history'
import { useNodesStore, type NodeDefinition, type ControlDefinition } from './nodes'
import { subflowDefault, PARAM_PORT_TYPES } from '@/utils/subflowDefault'
import * as fileFormat from '@/services/fileFormat'
import { sanitizeBindings, type ControlBinding } from '@/services/input/bindings'
import { sanitizeMotions, type Motion } from '@/services/input/recordMotion'
import { leaveOutDocSecrets, listDocSecrets, type DocSecret } from '@/utils/secretControls'
import { currentNodeVersion, nodeInitialData, nodeMigrate, savedVersion, versionToSave } from '@/services/nodeMigrations'
import { clearBlankNumbers, fixLegacyNodeData } from '@/utils/legacyNodeData'
import type { ExposedControl } from './ui'
import type { ControlLayout } from '@/utils/controlPanelLayout'
import { freshNodeIds, renameListedNodeIds, renewNodeIds } from '@/utils/renewNodeIds'
import type { NodePreset, Scene } from '@/utils/presets'
import {
  CODE_DISABLED_KEY,
  CODE_NODE_TYPES,
  isCodeNodeType,
  needsTrustPrompt,
  requestImportTrust,
  summarizeFlowTrust,
} from '@/services/security/flowTrust'

/**
 * Resolve the Vue Flow node `type`: a node whose nodeType has a dedicated custom
 * component renders with that component; everything else uses 'custom' (BaseNode).
 */
function resolveVueFlowType(nodeType: string): string {
  return isCustomNodeTypeId(nodeType) ? nodeType : 'custom'
}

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

/** Resolve a node definition by type (the nodes store getter). */
type GetDef = (type: string) => NodeDefinition | undefined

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

// `data` keys that are NOT persisted control state. `nodeType`/`label` are
// structural; `definition` is the stale embedded copy (resolved from the registry
// instead); `_unknownType` is the transient placeholder flag (re-derived on load).
// Everything else IS preserved — including `_width`/`_height` (e.g. KeyboardNode)
// and `_dynamicInputs`/`_dynamicControls`/`_dynamicOutputs` (shader/dispatch),
// which are real persisted state regenerated only while the engine runs
// (ExecutionEngine.ts:461). Stripping them would lose node sizing/ports until play.
// `_savedVersion`: a placeholder's saved data version, kept so the type migrates from it once known.
const RESERVED_DATA_KEYS = new Set(['nodeType', 'label', 'definition', '_unknownType', '_savedVersion'])
function isControlKey(key: string): boolean {
  return !RESERVED_DATA_KEYS.has(key)
}

// Dynamic port/control descriptors. For a KNOWN node these are real persisted
// state (shader/dispatch regenerate them only while running). For a PLACEHOLDER
// they are *derived* from its surviving edges on every load — persisting those
// would pollute the node with stale handles if its type later becomes known.
const DYNAMIC_PORT_KEYS = new Set(['_dynamicInputs', '_dynamicOutputs', '_dynamicControls'])

type DynPort = { id: string; type: string; label: string }

/**
 * Subflow node parameters (SUBFLOW_REBUILD_SPEC phase 6): a control on the instance for each
 * Number, String or Boolean input port, keyed by the port's id, so each instance can set its own
 * value when the port isn't wired (wire, then this, then the subflow's Default: expandGraph.ts).
 * Left as it is, the subflow's Default applies.
 */
function subflowParamControls(sub: FlowState): ControlDefinition[] {
  const out: ControlDefinition[] = []
  for (const p of sub.subflowInputs) {
    const portNode = sub.nodes.find((n) => n.data?.portId === p.id)
    const def = subflowDefault(portNode?.data?.defaultValue, p.type)
    const description = 'This Subflow node\'s own value when the port isn\'t wired; left empty, the subflow\'s Default'
    if (!PARAM_PORT_TYPES.has(p.type)) continue
    // No Default: the control starts empty (the inner node keeps its own setting), not at a 0 it doesn't use.
    if (p.type === 'number') out.push({ id: p.id, type: 'number', label: p.name, default: typeof def === 'number' ? def : undefined, description, ...(typeof def === 'number' ? {} : { props: { placeholder: 'inner node\'s own' } }) })
    else if (p.type === 'boolean') out.push({ id: p.id, type: 'toggle', label: p.name, default: def === true, description })
    else if (p.type === 'string') out.push({ id: p.id, type: 'text', label: p.name, default: typeof def === 'string' ? def : '', description })
  }
  return out
}

/**
 * Convert an in-memory `FlowState` (Vue Flow nodes/edges) into a v2 document:
 * logic (controls) in `flow`, cosmetics (position/size/custom label) in `layout`,
 * the stale embedded definition dropped. Inverse of {@link docToFlowState}.
 */
function flowStateToDoc(flow: FlowState, getDef: GetDef): fileFormat.LatchFlowDoc {
  const nodes: fileFormat.NodeRecord[] = []
  const layoutNodes: Record<string, fileFormat.LayoutNode> = {}

  for (const n of flow.nodes) {
    const data = (n.data ?? {}) as Record<string, unknown>
    const type = data.nodeType as string | undefined
    if (!type) continue

    const isPlaceholder = data._unknownType === true
    const controls: Record<string, unknown> = {}
    for (const key of Object.keys(data)) {
      if (!isControlKey(key)) continue
      if (isPlaceholder && DYNAMIC_PORT_KEYS.has(key)) continue // derived from edges; never persist
      controls[key] = data[key]
    }
    // A known type is saved at its current version (its data was migrated on load); a placeholder,
    // or data from a newer LATCH, keeps the version it was written at.
    const version = versionToSave(type, data)
    nodes.push({ id: n.id, type, version, controls })

    const layout: fileFormat.LayoutNode = { x: n.position?.x ?? 0, y: n.position?.y ?? 0 }
    const dims = (n as { dimensions?: { width?: number; height?: number } }).dimensions
    if (typeof dims?.width === 'number') layout.w = dims.width
    if (typeof dims?.height === 'number') layout.h = dims.height
    // Persist a label only when the user customized it (differs from the
    // definition name) or the type is unknown — keeps default labels out of diffs.
    const def = getDef(type)
    const label = data.label as string | undefined
    // A placeholder's "Unknown: <type>" isn't a rename: it would stick once the type is known.
    if (typeof label === 'string' && (!def || label !== def.name) && label !== `Unknown: ${type}`) layout.label = label
    layoutNodes[n.id] = layout
  }

  const edges: fileFormat.EdgeRecord[] = flow.edges.map((e) => ({
    id: e.id as string,
    from: fileFormat.endpoint(e.source, e.sourceHandle),
    to: fileFormat.endpoint(e.target, e.targetHandle),
  }))

  const section: fileFormat.FlowSection = {
    id: flow.id,
    name: flow.name,
    kind: flow.isSubflow ? 'subflow' : 'main',
    nodes,
    edges,
  }
  if (flow.description) section.description = flow.description
  if (flow.icon) section.icon = flow.icon
  if (flow.category) section.category = flow.category
  if (flow.runInBackground) section.runInBackground = true
  if (flow.controlPanel) section.controlPanel = JSON.parse(JSON.stringify(flow.controlPanel))
  if (flow.presets && Object.keys(flow.presets).length) section.presets = JSON.parse(JSON.stringify(flow.presets))
  if (flow.scenes?.length) section.scenes = JSON.parse(JSON.stringify(flow.scenes))
  if (flow.bindings?.length) section.bindings = JSON.parse(JSON.stringify(flow.bindings))
  if (flow.motions?.length) section.motions = JSON.parse(JSON.stringify(flow.motions))
  if (flow.isSubflow) {
    section.ports = { inputs: flow.subflowInputs, outputs: flow.subflowOutputs }
  }

  return { format: fileFormat.FORMAT, formatVersion: fileFormat.FORMAT_VERSION, flow: section, layout: { nodes: layoutNodes } }
}

/**
 * A node kept in IndexedDB, brought to its type's current data version: its control keys go
 * through the type's `migrate()` from the `nodeVersion` it was saved at (missing = 1). The
 * reserved keys (type, label, placeholder marks) are kept as they are.
 *
 * A placeholder whose type is known now (`getDef`) becomes that node again: the placeholder marks
 * and the ports guessed from its wires go, its label is the node's name unless it was renamed, and
 * its data migrates from the version it was saved at. One still unknown is left as it is. Data
 * from a newer LATCH isn't migrated and keeps its version (`_savedVersion`) for the next save.
 */
export function migrateStoredNode<N extends { data?: Record<string, unknown>; nodeVersion?: unknown }>(
  node: N,
  getDef: (type: string) => { name: string } | undefined = () => undefined,
): N {
  let data = node.data ?? {}
  const type = data.nodeType
  if (typeof type !== 'string') return node
  let from = savedVersion(node.nodeVersion)
  let revived = false
  if (data._unknownType === true) {
    const def = getDef(type)
    if (!def) return node
    from = savedVersion(data._savedVersion ?? node.nodeVersion)
    const rest: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(data)) {
      if (k === '_unknownType' || k === '_savedVersion' || DYNAMIC_PORT_KEYS.has(k)) continue
      rest[k] = v
    }
    if (rest.label === `Unknown: ${type}`) rest.label = def.name
    data = rest
    revived = true
  }
  const current = currentNodeVersion(type)
  if (from > current) {
    const next = { ...data, _savedVersion: from }
    return { ...node, data: next, nodeVersion: from }
  }
  const migrate = nodeMigrate(type)
  if (from === current || !migrate) return revived ? { ...node, data, nodeVersion: current } : node
  const controls: Record<string, unknown> = {}
  const kept: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data)) (isControlKey(k) ? controls : kept)[k] = v
  let migrated: Record<string, unknown>
  try {
    migrated = migrate({ ...controls }, from)
  } catch (e) {
    // A migrate() that throws must not stop the library loading (which also left autosave off):
    // keep the data as saved, and its version, so it migrates once the node's code is fixed.
    console.error(`[flows] ${type}: migrating saved data from version ${from} failed; kept as saved.`, e)
    return { ...node, data: { ...data, _savedVersion: from }, nodeVersion: from }
  }
  const next = { ...kept }
  for (const [k, v] of Object.entries(migrated)) if (isControlKey(k)) next[k] = v
  return { ...node, data: next, nodeVersion: current }
}

/** A code node's source key (credentials in it travel as written: it's code). */
const codeKeyOf = (type: string): string | undefined => (isCodeNodeType(type) ? CODE_NODE_TYPES[type].codeKey : undefined)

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
  const code = typeof next.nodeType === 'string' && isCodeNodeType(next.nodeType)
    ? CODE_NODE_TYPES[next.nodeType].codeKey
    : null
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
 * A subflow's ports come from its Subflow Input and Output nodes: one port per node, named and typed
 * by the node's Port Name and Type, in the order they had (new ones by height on the canvas). A
 * port node dropped in by hand gets its port here; a deleted one takes its port with it (and
 * syncSubflowInstances then drops wires to it). Port records from a file are rebuilt, never trusted.
 * Returns whether anything changed (the flow is then marked changed).
 */
export function syncSubflowPorts(flow: FlowState): boolean {
  let changed = false
  const rebuild = (list: unknown, type: 'subflow-input' | 'subflow-output'): SubflowPort[] => {
    const old = Array.isArray(list) ? list.filter((p): p is SubflowPort => !!p && typeof p.id === 'string') : []
    const nodes = flow.nodes.filter((n) => n.data?.nodeType === type).sort((a, b) => a.position.y - b.position.y)
    const seen = new Set<string>()
    for (const n of nodes) {
      let pid = n.data.portId
      // A node without a port id (dropped in by hand), or a copy sharing one, gets its own.
      if (typeof pid !== 'string' || !pid || seen.has(pid)) {
        pid = old.find((p) => p.nodeId === n.id && !seen.has(p.id))?.id ?? nanoid()
        n.data = { ...n.data, portId: pid }
        changed = true
      }
      seen.add(pid as string)
    }
    const fallback = type === 'subflow-input' ? 'input' : 'output'
    const portOf = (n: Node): SubflowPort => ({
      id: n.data.portId as string,
      name: String(n.data.portName || n.data.label || fallback),
      type: String(n.data.portType || 'any'),
      nodeId: n.id,
    })
    const byPort = new Map(nodes.map((n) => [n.data.portId as string, n]))
    const next: SubflowPort[] = []
    for (const p of old) {
      const n = byPort.get(p.id)
      if (n) {
        next.push(portOf(n))
        byPort.delete(p.id)
      }
    }
    for (const n of byPort.values()) next.push(portOf(n))
    if (JSON.stringify(next) !== JSON.stringify(list)) changed = true
    return next
  }
  const inputs = rebuild(flow.subflowInputs, 'subflow-input')
  const outputs = rebuild(flow.subflowOutputs, 'subflow-output')
  if (changed) {
    flow.subflowInputs = inputs
    flow.subflowOutputs = outputs
    flow.dirty = true
    flow.updatedAt = new Date()
  }
  return changed
}

/** A file's presets, if shaped right (values are only applied through the presettable filter). */
function isPresetMap(v: unknown): v is Record<string, NodePreset[]> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  return Object.values(v).every((list) => Array.isArray(list) && list.every((p) => p && typeof p.name === 'string' && p.values && typeof p.values === 'object'))
}

/** A file's scenes, if shaped right. */
function isSceneList(v: unknown): v is Scene[] {
  return Array.isArray(v) && v.every((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && s.values && typeof s.values === 'object')
}

interface DocImportResult {
  flow: FlowState
  migrated: number
  unknownNodes: number
  droppedEdges: number
  errors: string[]
}

/**
 * Why a document can't be imported at all, or null. Validation's errors are structural (duplicate or
 * missing node ids, a file from a newer LATCH, controls that aren't plain data): importing anyway
 * gave two nodes one id, or nodes without ports wired to nothing, with no sign but a console warning.
 */
function unimportable(doc: fileFormat.LatchFlowDoc, getDef: GetDef): string | null {
  const v = fileFormat.validateDocument(doc, { isKnownType: (t: string) => !!getDef(t) })
  if (v.ok) return null
  const newer = v.errors.find((e) => e.startsWith('formatVersion'))
  return newer ? 'it was made by a newer LATCH; update LATCH to open it' : v.errors.slice(0, 3).join('; ')
}

/**
 * Reconstruct an in-memory `FlowState` from a v2 document: rebuild Vue Flow
 * nodes (label from the registry, position from layout), per-node-migrate stale
 * data, render an unknown `type` as a placeholder whose ports are derived from
 * its surviving edges (so wires stay attached — degrade, never shatter), and
 * drop dangling edges. Inverse of {@link flowStateToDoc}.
 */
function docToFlowState(doc: fileFormat.LatchFlowDoc, getDef: GetDef): DocImportResult {
  const isKnownType = (t: string) => !!getDef(t)
  const validation = fileFormat.validateDocument(doc, { isKnownType })
  // The versions as saved (migration re-stamps them), for load-time fixes that depend on them.
  const savedVersionById = new Map(doc.flow.nodes.map((nr) => [nr.id, savedVersion(nr.version)]))
  const resolver: fileFormat.NodeMigrationResolver = (t) => (getDef(t) ? { version: currentNodeVersion(t), migrate: nodeMigrate(t) } : undefined)
  const { doc: migrated, migratedCount } = fileFormat.migrateDocumentNodes(doc, resolver)

  const droppedSet = new Set(validation.droppedEdgeIds)
  const unknownSet = new Set(validation.unknownNodeIds)

  // Derive placeholder ports for unknown nodes from the edges that touch them.
  const inPorts = new Map<string, Map<string, DynPort>>()
  const outPorts = new Map<string, Map<string, DynPort>>()
  if (unknownSet.size) {
    for (const e of migrated.flow.edges) {
      if (droppedSet.has(e.id)) continue
      const f = fileFormat.parseEndpoint(e.from)
      const t = fileFormat.parseEndpoint(e.to)
      if (unknownSet.has(f.node) && f.port) {
        if (!outPorts.has(f.node)) outPorts.set(f.node, new Map())
        outPorts.get(f.node)!.set(f.port, { id: f.port, type: 'any', label: f.port })
      }
      if (unknownSet.has(t.node) && t.port) {
        if (!inPorts.has(t.node)) inPorts.set(t.node, new Map())
        inPorts.get(t.node)!.set(t.port, { id: t.port, type: 'any', label: t.port })
      }
    }
  }

  const nodes: Node[] = migrated.flow.nodes.map((nr) => {
    const def = getDef(nr.type)
    const ln = doc.layout.nodes[nr.id] ?? { x: 0, y: 0 }
    // Reserved keys (nodeType/label/definition/_unknownType) are never taken from a file's
    // controls — a `controls.nodeType` would otherwise override the declared type and slip a
    // code node past the import trust summary (which reads `nr.type`).
    const data: Record<string, unknown> = { nodeType: nr.type }
    for (const [k, v] of Object.entries(nr.controls ?? {})) {
      if (!RESERVED_DATA_KEYS.has(k)) data[k] = v
    }
    data.label = ln.label ?? def?.name ?? `Unknown: ${nr.type}`
    // Data from a newer LATCH (not migrated here), or whose migrate() failed (fileFormat keeps it as
    // saved): keep its version for the next save, so it isn't stamped current unmigrated.
    if (def && savedVersion(nr.version) !== currentNodeVersion(nr.type)) data._savedVersion = savedVersion(nr.version)
    if (!def) {
      data._unknownType = true
      data._savedVersion = savedVersion(nr.version)
      data._dynamicInputs = [...(inPorts.get(nr.id)?.values() ?? [])]
      data._dynamicOutputs = [...(outPorts.get(nr.id)?.values() ?? [])]
    }
    const node: Node = { id: nr.id, type: resolveVueFlowType(nr.type), position: { x: ln.x, y: ln.y }, data }
    if (ln.w !== undefined || ln.h !== undefined) {
      (node as { dimensions?: { width: number; height: number } }).dimensions = { width: ln.w ?? 0, height: ln.h ?? 0 }
    }
    return node
  })

  const edges: Edge[] = migrated.flow.edges
    .filter((e) => !droppedSet.has(e.id))
    .map((e) => {
      const f = fileFormat.parseEndpoint(e.from)
      const t = fileFormat.parseEndpoint(e.to)
      return { id: e.id, source: f.node, sourceHandle: f.port || undefined, target: t.node, targetHandle: t.port || undefined } as Edge
    })

  const now = new Date()
  const flow: FlowState = {
    id: doc.flow.id || nanoid(),
    name: doc.flow.name,
    description: doc.flow.description ?? '',
    nodes: clearBlankNumbers(fixLegacyNodeData(nodes, edges, (n) => savedVersionById.get(n.id) ?? 1), getDef),
    edges,
    createdAt: now,
    updatedAt: now,
    dirty: false,
    isSubflow: doc.flow.kind === 'subflow',
    subflowInputs: doc.flow.ports?.inputs ?? [],
    subflowOutputs: doc.flow.ports?.outputs ?? [],
    icon: doc.flow.icon,
    category: doc.flow.category,
    ...(doc.flow.runInBackground ? { runInBackground: true } : {}),
    ...(doc.flow.controlPanel ? { controlPanel: doc.flow.controlPanel as unknown as FlowControlPanel } : {}),
    ...(isPresetMap(doc.flow.presets) ? { presets: doc.flow.presets } : {}),
    ...(isSceneList(doc.flow.scenes) ? { scenes: doc.flow.scenes } : {}),
    ...(doc.flow.bindings?.length ? { bindings: sanitizeBindings(doc.flow.bindings) } : {}),
    ...(doc.flow.motions?.length ? { motions: sanitizeMotions(doc.flow.motions) } : {}),
  }
  return { flow, migrated: migratedCount, unknownNodes: validation.unknownNodeIds.length, droppedEdges: validation.droppedEdgeIds.length, errors: validation.errors }
}

/**
 * Port definition for subflow inputs/outputs
 */
/** Room between a subflow's port nodes and the nodes they connect to (wider than a node). */
const SUBFLOW_PORT_GAP = 340

/**
 * Wires removed from subflow instances because their port went, by flow. When the port comes back
 * (undoing its removal inside the subflow, or switching the node back), so do they, if both their
 * ends are there. `waiting`: the wire is out and its port was missing at the last sync, so the port
 * coming back brings it back; a wire back some other way (an undo step) is kept, not waiting, so
 * that it can wait again if it goes with its port again. `alongside`: the other wires into its
 * input when it was removed; a single-wire input wired anew since is left as it is.
 */
interface PrunedWire { edge: Edge; waiting: boolean; alongside: string[] }
const prunedSubflowWires = new Map<string, PrunedWire[]>()
/** Wires deleted on purpose never come back with a port. */
function forgetPrunedWires(flowId: string, edgeIds: ReadonlySet<string>): void {
  const list = prunedSubflowWires.get(flowId)
  if (!list) return
  const left = list.filter((w) => !edgeIds.has(w.edge.id))
  if (left.length) prunedSubflowWires.set(flowId, left)
  else prunedSubflowWires.delete(flowId)
}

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
      const blob = new Blob([this.exportFlow(flowId, opts)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const slug = flow.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'flow'
      a.download = `${slug}.latch.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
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
      forgetPrunedWires(this.activeFlow.id, new Set([edgeId]))
      this.activeFlow.updatedAt = new Date()
      this.activeFlow.dirty = true
    },

    removeEdges(edgeIds: string[]) {
      if (!this.activeFlow || edgeIds.length === 0) return

      const idsSet = new Set(edgeIds)
      this.activeFlow.edges = this.activeFlow.edges.filter((e) => !idsSet.has(e.id))
      forgetPrunedWires(this.activeFlow.id, idsSet)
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

    /**
     * Add an input port to a subflow
     */
    addSubflowInput(flowId: string, name: string, type: string = 'any'): SubflowPort | null {
      const flow = this.flows.find((f) => f.id === flowId)
      if (!flow || !flow.isSubflow) return null

      // Create a SubflowInput node inside the subflow
      const nodeId = nanoid()
      const portId = nanoid()

      // Add the SubflowInput node
      const inputNode: Node = {
        id: nodeId,
        type: 'custom',
        position: { x: 50, y: 50 + flow.subflowInputs.length * 100 },
        data: {
          nodeType: 'subflow-input',
          label: name,
          portName: name,
          portType: type,
          portId: portId,
        },
      }
      flow.nodes.push(inputNode)

      // Create the port definition
      const port: SubflowPort = {
        id: portId,
        name,
        type,
        nodeId,
      }
      flow.subflowInputs.push(port)
      flow.updatedAt = new Date()
      flow.dirty = true

      return port
    },

    /**
     * Add an output port to a subflow
     */
    addSubflowOutput(flowId: string, name: string, type: string = 'any'): SubflowPort | null {
      const flow = this.flows.find((f) => f.id === flowId)
      if (!flow || !flow.isSubflow) return null

      // Create a SubflowOutput node inside the subflow
      const nodeId = nanoid()
      const portId = nanoid()

      // Add the SubflowOutput node
      const outputNode: Node = {
        id: nodeId,
        type: 'custom',
        position: { x: 400, y: 50 + flow.subflowOutputs.length * 100 },
        data: {
          nodeType: 'subflow-output',
          label: name,
          portName: name,
          portType: type,
          portId: portId,
        },
      }
      flow.nodes.push(outputNode)

      // Create the port definition
      const port: SubflowPort = {
        id: portId,
        name,
        type,
        nodeId,
      }
      flow.subflowOutputs.push(port)
      flow.updatedAt = new Date()
      flow.dirty = true

      return port
    },

    /**
     * Remove a subflow port (and its associated node)
     */
    removeSubflowPort(flowId: string, portId: string, isInput: boolean) {
      const flow = this.flows.find((f) => f.id === flowId)
      if (!flow || !flow.isSubflow) return

      const ports = isInput ? flow.subflowInputs : flow.subflowOutputs
      const portIndex = ports.findIndex((p) => p.id === portId)
      if (portIndex === -1) return

      const port = ports[portIndex]

      // Remove the associated node and its edges
      flow.nodes = flow.nodes.filter((n) => n.id !== port.nodeId)
      flow.edges = flow.edges.filter(
        (e) => e.source !== port.nodeId && e.target !== port.nodeId
      )

      // Remove the port
      ports.splice(portIndex, 1)
      flow.updatedAt = new Date()
      flow.dirty = true
    },

    /**
     * Update a subflow port's properties
     */
    updateSubflowPort(flowId: string, portId: string, updates: { name?: string; type?: string }) {
      const flow = this.flows.find((f) => f.id === flowId)
      if (!flow || !flow.isSubflow) return

      // Find the port in inputs or outputs
      let port = flow.subflowInputs.find((p) => p.id === portId)
      if (!port) {
        port = flow.subflowOutputs.find((p) => p.id === portId)
      }
      if (!port) return

      // Update port
      if (updates.name !== undefined) port.name = updates.name
      if (updates.type !== undefined) port.type = updates.type

      // Update the associated node's data
      const node = flow.nodes.find((n) => n.id === port!.nodeId)
      if (node) {
        if (updates.name !== undefined) {
          node.data = { ...node.data, label: updates.name, portName: updates.name }
        }
        if (updates.type !== undefined) {
          node.data = { ...node.data, portType: updates.type }
        }
      }

      flow.updatedAt = new Date()
      flow.dirty = true
    },

    /**
     * Give every subflow instance the ports of the subflow it runs (`_dynamicInputs` /
     * `_dynamicOutputs`, typed, as BaseNode, wiring and the engine read them), and drop wires to
     * ports the subflow no longer has. An instance whose subflow is missing is left as it is (its
     * wires too), so a subflow that comes back later finds them. Returns what changed.
     */
    syncSubflowInstances(): { updated: number; pruned: number } {
      let updated = 0
      let pruned = 0
      for (const flow of this.flows) if (flow.isSubflow) syncSubflowPorts(flow)
      const toPorts = (list: SubflowPort[]) => list.map((p) => ({ id: p.id, type: p.type || 'any', label: p.name }))
      for (const flow of this.flows) {
        for (const node of flow.nodes) {
          if (!hostsSubflow(node.data?.nodeType)) continue
          const sub = typeof node.data.subflowId === 'string' ? this.flows.find((f) => f.id === node.data.subflowId && f.isSubflow) : undefined
          if (!sub) continue
          const ins = toPorts(sub.subflowInputs)
          // A Replicator's outputs are lists (one item a copy): typed any, so they reach list inputs.
          const outs = node.data.nodeType === 'replicator'
            ? sub.subflowOutputs.map((p) => ({ id: p.id, type: 'any', label: `${p.name} (list)` }))
            : toPorts(sub.subflowOutputs)
          const params = subflowParamControls(sub)
          if (
            JSON.stringify(node.data._dynamicInputs ?? []) !== JSON.stringify(ins) ||
            JSON.stringify(node.data._dynamicOutputs ?? []) !== JSON.stringify(outs) ||
            JSON.stringify(node.data._dynamicControls ?? []) !== JSON.stringify(params)
          ) {
            node.data = { ...node.data, _dynamicInputs: ins, _dynamicOutputs: outs, _dynamicControls: params }
            updated++
          }
          const inIds = new Set(ins.map((p) => p.id))
          const outIds = new Set(outs.map((p) => p.id))
          const kept = flow.edges.filter((e) =>
            !(e.target === node.id && !inIds.has(e.targetHandle ?? '')) && !(e.source === node.id && !outIds.has(e.sourceHandle ?? '')))
          if (kept.length !== flow.edges.length) {
            pruned += flow.edges.length - kept.length
            const gone: Edge[] = JSON.parse(JSON.stringify(flow.edges.filter((e) => !kept.includes(e))))
            const goneIds = new Set(gone.map((e) => e.id))
            const entries = gone.map((edge) => ({
              edge,
              waiting: true,
              alongside: kept.filter((x) => x.target === edge.target && x.targetHandle === edge.targetHandle).map((x) => x.id),
            }))
            prunedSubflowWires.set(flow.id, [...(prunedSubflowWires.get(flow.id) ?? []).filter((w) => !goneIds.has(w.edge.id)), ...entries])
            flow.edges = kept
            flow.dirty = true
            flow.updatedAt = new Date()
          }
        }
      }
      // A port that came back brings back the wires removed with it, once both ends of the wire and
      // both its ports are there. A wire is only brought back at the sync that sees its port return
      // (`waiting`): one that is out while its port is there was deleted on purpose and is forgotten.
      // A wire whose node is gone keeps waiting (undoing that delete brings the node back).
      const nodes = useNodesStore()
      for (const flow of this.flows) {
        const stash = prunedSubflowWires.get(flow.id)
        if (!stash?.length) continue
        const byId = new Map(flow.nodes.map((n) => [n.id, n]))
        const hasPort = (id: string, handle: string | null | undefined, list: '_dynamicInputs' | '_dynamicOutputs') => {
          const n = byId.get(id)
          if (!n) return false
          if (!hostsSubflow(n.data?.nodeType)) return true
          const ports = n.data?.[list]
          return Array.isArray(ports) && ports.some((p: { id?: unknown }) => p?.id === (handle ?? ''))
        }
        const takesMany = (id: string, handle: string | null | undefined) => {
          const type = byId.get(id)?.data?.nodeType
          if (hostsSubflow(type)) return false
          return !!nodes.getDefinition(type)?.inputs.find((p) => p.id === handle)?.multiple
        }
        const same = (x: Edge, e: Edge) =>
          x.id === e.id || (x.source === e.source && x.sourceHandle === e.sourceHandle && x.target === e.target && x.targetHandle === e.targetHandle)
        const kept: PrunedWire[] = []
        const back: Edge[] = []
        for (const w of stash) {
          const e = w.edge
          if (flow.edges.some((x) => same(x, e)) || back.some((x) => same(x, e))) {
            kept.push({ ...w, waiting: false }) // in place: may wait again if its port goes again
            continue
          }
          if (!byId.has(e.source) || !byId.has(e.target)) {
            kept.push(w)
            continue
          }
          if (!hasPort(e.source, e.sourceHandle, '_dynamicOutputs') || !hasPort(e.target, e.targetHandle, '_dynamicInputs')) {
            kept.push({ ...w, waiting: true })
            continue
          }
          if (!w.waiting) continue // deleted while its port was there: forgotten
          const taken = flow.edges.some((x) => x.target === e.target && x.targetHandle === e.targetHandle && !w.alongside.includes(x.id))
          if (taken && !takesMany(e.target, e.targetHandle)) continue
          back.push(e)
          kept.push({ ...w, waiting: false })
        }
        if (kept.length) prunedSubflowWires.set(flow.id, kept)
        else prunedSubflowWires.delete(flow.id)
        if (!back.length) continue
        flow.edges = [...flow.edges, ...back]
        flow.dirty = true
        flow.updatedAt = new Date()
      }
      return { updated, pruned }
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

      // Get selected nodes
      const selectedNodes = sourceFlow.nodes.filter((n) => nodeIds.includes(n.id))
      if (selectedNodes.length === 0) return null

      // Get edges between selected nodes
      const nodeIdSet = new Set(nodeIds)
      const internalEdges = sourceFlow.edges.filter(
        (e) => nodeIdSet.has(e.source) && nodeIdSet.has(e.target)
      )

      // Find edges that cross the selection boundary (inputs/outputs)
      const incomingEdges = sourceFlow.edges.filter(
        (e) => !nodeIdSet.has(e.source) && nodeIdSet.has(e.target)
      )
      const outgoingEdges = sourceFlow.edges.filter(
        (e) => nodeIdSet.has(e.source) && !nodeIdSet.has(e.target)
      )

      // Calculate bounding box for positioning
      const minX = Math.min(...selectedNodes.map((n) => n.position.x))
      const minY = Math.min(...selectedNodes.map((n) => n.position.y))

      // Create the subflow (dirty: only changed flows are saved, and nothing else may touch it)
      const subflow = this.createSubflow(name)
      subflow.dirty = true

      // Copy nodes with adjusted positions
      const nodeIdMap = new Map<string, string>() // old ID -> new ID
      for (const node of selectedNodes) {
        const newId = nanoid()
        nodeIdMap.set(node.id, newId)

        const newNode: Node = {
          ...JSON.parse(JSON.stringify(node)),
          id: newId,
          position: {
            x: node.position.x - minX + 150, // Offset to leave room for input nodes
            y: node.position.y - minY + 50,
          },
        }
        subflow.nodes.push(newNode)
      }

      // Copy internal edges with updated IDs
      for (const edge of internalEdges) {
        const newSource = nodeIdMap.get(edge.source)
        const newTarget = nodeIdMap.get(edge.target)
        if (!newSource || !newTarget) continue // Skip edges with missing nodes

        const newEdge: Edge = {
          id: nanoid(),
          source: newSource,
          sourceHandle: edge.sourceHandle,
          target: newTarget,
          targetHandle: edge.targetHandle,
        }
        subflow.edges.push(newEdge)
      }

      // Ports take the type and name of the inside port they connect to (not 'any'), so the
      // instance's ports are type-checked like any node's.
      const getDef = useNodesStore().getDefinition
      const portOf = (nodeId: string, handle: string | null | undefined, dir: 'inputs' | 'outputs') => {
        const n = selectedNodes.find((x) => x.id === nodeId)
        const type = n?.data?.nodeType as string | undefined
        const dyn = (n?.data?.[dir === 'inputs' ? '_dynamicInputs' : '_dynamicOutputs'] as Array<{ id: string; type: string; label?: string; multiple?: boolean }> | undefined) ?? []
        return (type ? getDef(type)?.[dir].find((p) => p.id === handle) : undefined) ?? dyn.find((p) => p.id === handle)
      }
      // One input port per inside port; but every wire into a `multiple` input (a 3D scene's
      // objects) gets its own, or all but one would be lost.
      const inKey = (edge: Edge) => (portOf(edge.target, edge.targetHandle, 'inputs')?.multiple ? edge.id : `${edge.target}:${edge.targetHandle}`)

      // Create subflow inputs for incoming connections
      const inputPortMap = new Map<string, SubflowPort>() // inKey -> port
      for (const edge of incomingEdges) {
        const key = inKey(edge)
        if (!inputPortMap.has(key)) {
          const inside = portOf(edge.target, edge.targetHandle, 'inputs')
          const port = this.addSubflowInput(subflow.id, inside?.label ?? edge.targetHandle ?? 'input', inside?.type ?? 'any')
          if (port) {
            inputPortMap.set(key, port)

            // Connect the input node to the internal node
            const targetId = nodeIdMap.get(edge.target)
            if (targetId) {
              subflow.edges.push({
                id: nanoid(),
                source: port.nodeId,
                sourceHandle: 'value',
                target: targetId,
                targetHandle: edge.targetHandle,
              })
            }
          }
        }
      }

      // Create subflow outputs for outgoing connections
      const outputPortMap = new Map<string, SubflowPort>() // "sourceNodeId:sourceHandle" -> port
      for (const edge of outgoingEdges) {
        const key = `${edge.source}:${edge.sourceHandle}`
        if (!outputPortMap.has(key)) {
          const inside = portOf(edge.source, edge.sourceHandle, 'outputs')
          const port = this.addSubflowOutput(subflow.id, inside?.label ?? edge.sourceHandle ?? 'output', inside?.type ?? 'any')
          if (port) {
            outputPortMap.set(key, port)

            // Connect the internal node to the output node
            const sourceId = nodeIdMap.get(edge.source)
            if (sourceId) {
              subflow.edges.push({
                id: nanoid(),
                source: sourceId,
                sourceHandle: edge.sourceHandle,
                target: port.nodeId,
                targetHandle: 'value',
              })
            }
          }
        }
      }

      // Lay the port nodes out around the copied nodes, inputs to the left and outputs to the right
      // (they were put at fixed spots, on top of the nodes they connect to).
      const copied = new Set(nodeIdMap.values())
      const content = subflow.nodes.filter((n) => copied.has(n.id))
      if (content.length) {
        const left = Math.min(...content.map((n) => n.position.x))
        const right = Math.max(...content.map((n) => n.position.x))
        const top = Math.min(...content.map((n) => n.position.y))
        subflow.subflowInputs.forEach((port, i) => {
          const n = subflow.nodes.find((x) => x.id === port.nodeId)
          if (n) n.position = { x: left - SUBFLOW_PORT_GAP, y: top + i * 140 }
        })
        subflow.subflowOutputs.forEach((port, i) => {
          const n = subflow.nodes.find((x) => x.id === port.nodeId)
          if (n) n.position = { x: right + SUBFLOW_PORT_GAP, y: top + i * 140 }
        })
      }

      // Calculate center position of selected nodes for subflow instance placement
      const centerX = selectedNodes.reduce((sum, n) => sum + n.position.x, 0) / selectedNodes.length
      const centerY = selectedNodes.reduce((sum, n) => sum + n.position.y, 0) / selectedNodes.length

      // Remove selected nodes and their edges from source flow
      sourceFlow.nodes = sourceFlow.nodes.filter((n) => !nodeIdSet.has(n.id))
      sourceFlow.edges = sourceFlow.edges.filter(
        (e) => !nodeIdSet.has(e.source) && !nodeIdSet.has(e.target)
      )

      // Add subflow instance node to source flow
      const instanceNodeId = nanoid()
      const instanceNode: Node = {
        id: instanceNodeId,
        type: 'custom',
        position: { x: centerX, y: centerY },
        data: {
          nodeType: 'subflow',
          label: name,
          subflowId: subflow.id,
        },
      }
      sourceFlow.nodes.push(instanceNode)

      // Reconnect incoming edges to the subflow instance
      for (const edge of incomingEdges) {
        const port = inputPortMap.get(inKey(edge))
        if (port) {
          sourceFlow.edges.push({
            id: nanoid(),
            source: edge.source,
            sourceHandle: edge.sourceHandle,
            target: instanceNodeId,
            targetHandle: port.id, // Use port ID as handle
          })
        }
      }

      // Reconnect outgoing edges from the subflow instance
      for (const edge of outgoingEdges) {
        const key = `${edge.source}:${edge.sourceHandle}`
        const port = outputPortMap.get(key)
        if (port) {
          sourceFlow.edges.push({
            id: nanoid(),
            source: instanceNodeId,
            sourceHandle: port.id, // Use port ID as handle
            target: edge.target,
            targetHandle: edge.targetHandle,
          })
        }
      }

      sourceFlow.updatedAt = new Date()
      sourceFlow.dirty = true
      // The instance's ports, typed, straight away.
      this.syncSubflowInstances()

      // Switch back to source flow
      this.activeFlowId = sourceFlow.id

      return { subflow, instanceNodeId }
    },

    /**
     * Convert a subflow back to its constituent nodes (unpack/explode)
     */
    unpackSubflowInstance(instanceNodeId: string): string[] | null {
      if (!this.activeFlow) return null

      const flow = this.activeFlow
      const instanceNode = flow.nodes.find((n) => n.id === instanceNodeId)
      if (!instanceNode || instanceNode.data?.nodeType !== 'subflow') return null

      const subflowId = instanceNode.data.subflowId as string
      const subflow = this.flows.find((f) => f.id === subflowId)
      if (!subflow) return null

      // Get edges connected to the instance
      const incomingEdges = flow.edges.filter((e) => e.target === instanceNodeId)
      const outgoingEdges = flow.edges.filter((e) => e.source === instanceNodeId)

      // Copy subflow nodes (excluding subflow-input and subflow-output nodes)
      const nodeIdMap = new Map<string, string>()
      const newNodeIds: string[] = []

      for (const node of subflow.nodes) {
        if (node.data?.nodeType === 'subflow-input' || node.data?.nodeType === 'subflow-output') {
          continue
        }

        const newId = nanoid()
        nodeIdMap.set(node.id, newId)
        newNodeIds.push(newId)

        const newNode: Node = {
          ...JSON.parse(JSON.stringify(node)),
          id: newId,
          position: {
            x: instanceNode.position.x + node.position.x - 150,
            y: instanceNode.position.y + node.position.y - 50,
          },
        }
        flow.nodes.push(newNode)
      }

      // Copy internal edges (excluding those connected to input/output nodes)
      for (const edge of subflow.edges) {
        const sourceNode = subflow.nodes.find((n) => n.id === edge.source)
        const targetNode = subflow.nodes.find((n) => n.id === edge.target)

        if (
          sourceNode?.data?.nodeType === 'subflow-input' ||
          targetNode?.data?.nodeType === 'subflow-output'
        ) {
          continue
        }

        const newSource = nodeIdMap.get(edge.source)
        const newTarget = nodeIdMap.get(edge.target)
        if (newSource && newTarget) {
          flow.edges.push({
            id: nanoid(),
            source: newSource,
            sourceHandle: edge.sourceHandle,
            target: newTarget,
            targetHandle: edge.targetHandle,
          })
        }
      }

      // Reconnect incoming edges
      for (const edge of incomingEdges) {
        // Find which input port this was connected to
        const inputPort = subflow.subflowInputs.find((p) => p.id === edge.targetHandle)
        if (inputPort) {
          // Everything the input node fed inside the subflow (a port can feed several nodes)
          for (const internalEdge of subflow.edges.filter((e) => e.source === inputPort.nodeId)) {
            const newTarget = nodeIdMap.get(internalEdge.target)
            if (!newTarget) continue
            flow.edges.push({
              id: nanoid(),
              source: edge.source,
              sourceHandle: edge.sourceHandle,
              target: newTarget,
              targetHandle: internalEdge.targetHandle,
            })
          }
        }
      }

      // An unwired input gave the inner nodes the instance's own value, else the subflow's Default:
      // unpacked, a Constant (or Textbox for text) gives it to them, so the flow computes the same.
      for (const port of subflow.subflowInputs) {
        if (incomingEdges.some((e) => e.targetHandle === port.id)) continue
        const portNode = subflow.nodes.find((n) => n.id === port.nodeId)
        const own = PARAM_PORT_TYPES.has(port.type) ? instanceNode.data?.[port.id] : undefined
        const value = own !== undefined && own !== null && own !== '' ? own : subflowDefault(portNode?.data?.defaultValue, port.type)
        if (value === undefined) continue
        const targets = subflow.edges
          .filter((e) => e.source === port.nodeId)
          .map((e) => [nodeIdMap.get(e.target), e.targetHandle] as const)
          .filter((t): t is readonly [string, string | null | undefined] => !!t[0])
        if (!targets.length) continue
        const text = typeof value === 'string'
        if (!text && typeof value !== 'number' && typeof value !== 'boolean') continue
        const position = { x: instanceNode.position.x - 260, y: instanceNode.position.y + 80 * subflow.subflowInputs.indexOf(port) }
        const source = text
          ? this.addNode('textbox', position, { label: port.name, text: value })
          : this.addNode('constant', position, { label: port.name, value: typeof value === 'boolean' ? (value ? 1 : 0) : value })
        if (!source) continue
        newNodeIds.push(source.id)
        for (const [target, handle] of targets) {
          flow.edges.push({ id: nanoid(), source: source.id, sourceHandle: text ? 'text' : 'value', target, targetHandle: handle ?? undefined })
        }
      }

      // Reconnect outgoing edges
      for (const edge of outgoingEdges) {
        // Find which output port this was connected from
        const outputPort = subflow.subflowOutputs.find((p) => p.id === edge.sourceHandle)
        if (outputPort) {
          // Find what was connected to the output node inside the subflow
          const internalEdge = subflow.edges.find(
            (e) => e.target === outputPort.nodeId
          )
          const newSource = internalEdge ? nodeIdMap.get(internalEdge.source) : undefined
          if (internalEdge && newSource) {
            flow.edges.push({
              id: nanoid(),
              source: newSource,
              sourceHandle: internalEdge.sourceHandle,
              target: edge.target,
              targetHandle: edge.targetHandle,
            })
          }
        }
      }

      // Remove the instance node and its edges
      flow.nodes = flow.nodes.filter((n) => n.id !== instanceNodeId)
      flow.edges = flow.edges.filter(
        (e) => e.source !== instanceNodeId && e.target !== instanceNodeId
      )

      flow.updatedAt = new Date()
      flow.dirty = true

      return newNodeIds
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
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)

      const a = document.createElement('a')
      a.href = url
      a.download = `latch-project-${new Date().toISOString().split('T')[0]}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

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
