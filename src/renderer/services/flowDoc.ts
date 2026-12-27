/**
 * A flow as a file and as the editor holds it (REFACTOR_PLAN 3.1): `flowStateToDoc` and its inverse
 * `docToFlowState` (placeholders for unknown types, per-node migration, dangling edges dropped),
 * `unimportable`, the IndexedDB load's `migrateStoredNode`, and the Subflow node's parameter
 * controls. No store: the flows store and persistence call these.
 */
import { nanoid } from 'nanoid'
import type { Node, Edge } from '@vue-flow/core'
import { isCustomNodeTypeId } from '@/registry/nodeTypeIds'
import type { NodeDefinition, ControlDefinition } from '@/stores/nodes'
import type { FlowState, FlowControlPanel } from '@/stores/flows'
import { subflowDefault, PARAM_PORT_TYPES } from '@/utils/subflowDefault'
import * as fileFormat from '@/services/fileFormat'
import { sanitizeBindings } from '@/services/input/bindings'
import { sanitizeMotions } from '@/services/input/recordMotion'
import { currentNodeVersion, nodeMigrate, savedVersion, versionToSave } from '@/services/nodeMigrations'
import { clearBlankNumbers, fixLegacyNodeData } from '@/utils/legacyNodeData'
import type { NodePreset, Scene } from '@/utils/presets'

/**
 * Resolve the Vue Flow node `type`: a node whose nodeType has a dedicated custom
 * component renders with that component; everything else uses 'custom' (BaseNode).
 */
export function resolveVueFlowType(nodeType: string): string {
  return isCustomNodeTypeId(nodeType) ? nodeType : 'custom'
}

/** Resolve a node definition by type (the nodes store getter). */
export type GetDef = (type: string) => NodeDefinition | undefined

// `data` keys that are NOT persisted control state. `nodeType`/`label` are
// structural; `definition` is the stale embedded copy (resolved from the registry
// instead); `_unknownType` is the transient placeholder flag (re-derived on load).
// Everything else IS preserved — including `_width`/`_height` (e.g. KeyboardNode)
// and `_dynamicInputs`/`_dynamicControls`/`_dynamicOutputs` (shader/dispatch),
// which are real persisted state regenerated only while the engine runs
// (ExecutionEngine.ts:461). Stripping them would lose node sizing/ports until play.
// `_savedVersion`: a placeholder's saved data version, kept so the type migrates from it once known.
export const RESERVED_DATA_KEYS = new Set(['nodeType', 'label', 'definition', '_unknownType', '_savedVersion'])
export function isControlKey(key: string): boolean {
  return !RESERVED_DATA_KEYS.has(key)
}

// Dynamic port/control descriptors. For a KNOWN node these are real persisted
// state (shader/dispatch regenerate them only while running). For a PLACEHOLDER
// they are *derived* from its surviving edges on every load — persisting those
// would pollute the node with stale handles if its type later becomes known.
const DYNAMIC_PORT_KEYS = new Set(['_dynamicInputs', '_dynamicOutputs', '_dynamicControls'])

type DynPort = { id: string; type: string; label: string }

/**
 * A node of a type that isn't here, as it's shown until it is: named after its type, with the ports
 * its wires are on, so they stay attached. Its settings are kept. `migrateStoredNode` turns it back.
 */
export function asPlaceholder<N extends Node>(node: N, edges: Edge[], name?: string): N {
  const { nodeType, label } = node.data ?? {}
  const ports = (handles: (string | null | undefined)[]): DynPort[] =>
    [...new Set(handles)].filter((h): h is string => !!h).map((id) => ({ id, type: 'any', label: id }))
  return {
    ...node,
    data: {
      ...node.data,
      label: label && label !== name ? label : `Unknown: ${nodeType}`,
      _unknownType: true,
      _savedVersion: savedVersion(node.data?._savedVersion ?? (node as { nodeVersion?: unknown }).nodeVersion),
      _dynamicInputs: ports(edges.filter((e) => e.target === node.id).map((e) => e.targetHandle)),
      _dynamicOutputs: ports(edges.filter((e) => e.source === node.id).map((e) => e.sourceHandle)),
    },
  }
}

/**
 * Subflow node parameters (SUBFLOW_REBUILD_SPEC phase 6): a control on the instance for each
 * Number, String or Boolean input port, keyed by the port's id, so each instance can set its own
 * value when the port isn't wired (wire, then this, then the subflow's Default: expandGraph.ts).
 * Left as it is, the subflow's Default applies.
 */
export function subflowParamControls(sub: FlowState): ControlDefinition[] {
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
export function flowStateToDoc(flow: FlowState, getDef: GetDef): fileFormat.LatchFlowDoc {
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

/** A file's presets, if shaped right (values are only applied through the presettable filter). */
export function isPresetMap(v: unknown): v is Record<string, NodePreset[]> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  return Object.values(v).every((list) => Array.isArray(list) && list.every((p) => p && typeof p.name === 'string' && p.values && typeof p.values === 'object'))
}

/** A file's scenes, if shaped right. */
export function isSceneList(v: unknown): v is Scene[] {
  return Array.isArray(v) && v.every((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && s.values && typeof s.values === 'object')
}

export interface DocImportResult {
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
export function unimportable(doc: fileFormat.LatchFlowDoc, getDef: GetDef): string | null {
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
export function docToFlowState(doc: fileFormat.LatchFlowDoc, getDef: GetDef): DocImportResult {
  const isKnownType = (t: string) => !!getDef(t)
  const validation = fileFormat.validateDocument(doc, { isKnownType })
  // The versions as saved (migration re-stamps them), for load-time fixes that depend on them.
  const savedVersionById = new Map(doc.flow.nodes.map((nr) => [nr.id, savedVersion(nr.version)]))
  const resolver: fileFormat.NodeMigrationResolver = (t) => (getDef(t) ? { version: currentNodeVersion(t), migrate: nodeMigrate(t) } : undefined)
  const { doc: migrated, migratedCount } = fileFormat.migrateDocumentNodes(doc, resolver)

  const droppedSet = new Set(validation.droppedEdgeIds)

  const records: Node[] = migrated.flow.nodes.map((nr) => {
    const def = getDef(nr.type)
    const ln = doc.layout.nodes[nr.id] ?? { x: 0, y: 0 }
    // Reserved keys (nodeType/label/definition/_unknownType) are never taken from a file's
    // controls — a `controls.nodeType` would otherwise override the declared type and slip a
    // code node past the import trust summary (which reads `nr.type`).
    const data: Record<string, unknown> = { nodeType: nr.type }
    for (const [k, v] of Object.entries(nr.controls ?? {})) {
      if (!RESERVED_DATA_KEYS.has(k)) data[k] = v
    }
    data.label = ln.label ?? def?.name
    // Data from a newer LATCH (not migrated here), or whose migrate() failed (fileFormat keeps it as
    // saved): keep its version for the next save, so it isn't stamped current unmigrated.
    // A type that isn't here keeps its version for when it is.
    if (!def || savedVersion(nr.version) !== currentNodeVersion(nr.type)) data._savedVersion = savedVersion(nr.version)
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
  const nodes = records.map((n) => (isKnownType(n.data.nodeType) ? n : asPlaceholder(n, edges)))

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
