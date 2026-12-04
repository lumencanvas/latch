/**
 * New ids for a flow's nodes, with everything in the flow that names them pointed at the new ones
 * (W3; audit 2026-12-03 #16). Node ids key executor state, the Control Panel (an entry belongs to
 * the flow holding its node), scenes, bindings and motions, so an imported copy that kept the ids
 * of a flow already open shared all of that with it: re-importing a flow moved its Control Panel
 * to the copy.
 *
 * Inside a flow, node ids appear in: edges (source/target; edge ids are made afresh too), Subflow
 * port definitions (`nodeId`; the port ids, which key a Subflow instance's parameter values, stay),
 * Control Panel entries (`nodeId`, and the `${nodeId}:${controlId}` entry ids and tile keys), scene
 * values (keyed by node id), bindings and motions (`nodeId`), and one control's saved text: Catch
 * Errors' Watch, which can list node ids (NODE_ID_LISTS). Nothing outside the flow names its nodes:
 * Subflow instances name a subflow by flow id.
 */
import { nanoid } from 'nanoid'
import type { Node } from '@vue-flow/core'
import type { FlowState } from '@/stores/flows'
import { tileNodeId } from './controlPanelLayout'

/** Controls whose saved text can list node ids, by node type (Catch Errors: "names, types or IDs"). */
const NODE_ID_LISTS: Readonly<Record<string, string>> = { 'catch-errors': 'nodes' }

/**
 * `node` with the node ids its saved data lists (NODE_ID_LISTS) changed to their new ids, so a copied
 * Catch Errors watches the copy's nodes, not the original's. A node inside a Subflow is named by the
 * path the engine gives it (`instance/inner`, `instance#2/inner` for For Each's copies): each step
 * is renamed. Other entries (names, types, ids not in `ids`) are kept as written. The same node when
 * nothing changes.
 */
export function renameListedNodeIds(node: Node, ids: ReadonlyMap<string, string>): Node {
  const control = NODE_ID_LISTS[node.data?.nodeType as string]
  const spec = control ? node.data?.[control] : undefined
  if (typeof spec !== 'string' || !spec) return node
  // Matched as Catch Errors matches them (logic.ts errorFilter): split on commas and newlines, trimmed, any case.
  const lower = new Map([...ids].map(([from, to]) => [from.toLowerCase(), to]))
  const step = (s: string) => {
    const hash = s.indexOf('#')
    const id = hash < 0 ? s : s.slice(0, hash)
    const to = lower.get(id.toLowerCase())
    return to ? to + s.slice(id.length) : s
  }
  const renamed = spec.replace(/[^,\n]+/g, (entry) => {
    const path = entry.trim()
    const to = path.split('/').map(step).join('/')
    return to === path ? entry : entry.replace(path, to)
  })
  return renamed === spec ? node : { ...node, data: { ...node.data, [control]: renamed } }
}

/** A new id for each of `flow`'s nodes: old id → new id. */
export function freshNodeIds(flow: FlowState): Map<string, string> {
  return new Map(flow.nodes.map((n) => [n.id, nanoid()]))
}

/**
 * Renew every node id of `flow` in place to `ids` (new ones by default); returns them. `named` is
 * what Catch Errors' Watch lists are renamed by: for flows imported together, all of their ids, as a
 * list can name a node in another of them (a Subflow's, through its instance).
 */
export function renewNodeIds(flow: FlowState, ids: ReadonlyMap<string, string> = freshNodeIds(flow), named: ReadonlyMap<string, string> = ids): ReadonlyMap<string, string> {
  const to = (id: string) => ids.get(id) ?? id

  flow.nodes = flow.nodes.map((n) => renameListedNodeIds({ ...n, id: to(n.id) }, named))
  flow.edges = flow.edges.map((e) => ({ ...e, id: nanoid(), source: to(e.source), target: to(e.target) }))
  flow.subflowInputs = flow.subflowInputs.map((p) => ({ ...p, nodeId: to(p.nodeId) }))
  flow.subflowOutputs = flow.subflowOutputs.map((p) => ({ ...p, nodeId: to(p.nodeId) }))
  if (flow.controlPanel) {
    flow.controlPanel = {
      // An entry's id is `${nodeId}:${controlId}`, as exposeControl makes it.
      exposed: flow.controlPanel.exposed.map((c) => ({ ...c, nodeId: to(c.nodeId), id: `${to(c.nodeId)}:${c.controlId}` })),
      // A tile key is a node id, or `${nodeId}:${controlId}` for an exposed control's tile.
      layout: flow.controlPanel.layout.map((l) => {
        const node = tileNodeId(l.nodeId)
        return { ...l, nodeId: `${to(node)}${l.nodeId.slice(node.length)}` }
      }),
    }
  }
  if (flow.scenes) {
    flow.scenes = flow.scenes.map((sc) => ({ ...sc, values: Object.fromEntries(Object.entries(sc.values).map(([id, row]) => [to(id), row])) }))
  }
  if (flow.bindings) flow.bindings = flow.bindings.map((b) => ({ ...b, id: nanoid(8), nodeId: to(b.nodeId) }))
  if (flow.motions) flow.motions = flow.motions.map((m) => ({ ...m, id: nanoid(8), nodeId: to(m.nodeId) }))
  return ids
}
