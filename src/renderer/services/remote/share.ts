/**
 * What a phone remote sees of a flow, and what it may set: the Control Panel's tiles, nothing else.
 *
 * A phone gets each tile's node with only the values its tile shows, so a key or an address elsewhere
 * on that node never leaves the computer. It may set what its tile sets, checked against the control's
 * own definition: the list scenes use (`presets.sceneControls`), plus what's played rather than set.
 */
import type { ControlDefinition, NodeDefinition, NodePerformance } from '@/engine/nodeDefinition'
import { useNodesStore } from '@/stores/nodes'
import { useFlowsStore, type FlowState } from '@/stores/flows'
import { useControlPanelStore, type ControlLayout, type ExposedControl } from '@/stores/controlPanel'
import { panelTile } from '@/registry/panelTiles'
import { tileControls } from '@/utils/controlPanelTiles'
import { effectiveControls } from '@/utils/effectiveControls'
import { isPresettable } from '@/utils/presets'
import { emptyControllerState, type ControllerState } from '@/services/input/controllerState'

type Values = Record<string, unknown>

/** The panel itself: which tiles, where, and the scenes. */
export interface SharedPanel {
  flow: string
  name: string
  nodes: string[]
  layout: ControlLayout[]
  exposed: ExposedControl[]
  scenes: Array<{ id: string; name: string }>
}

export interface SharedNode {
  id: string
  type: string
  data: Values
}

export interface Shared {
  panel: SharedPanel
  nodes: Map<string, SharedNode>
  /** Definitions of the nodes' types, with the shared controls only. */
  definitions: Map<string, NodeDefinition>
}

/** The controls a phone can draw: a file, a device or a connection is the computer's to choose. */
const DRAWN = new Set(['slider', 'number', 'toggle', 'select', 'text', 'color', 'gradient', 'curve'])

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined)
const within = (v: unknown, lo: number, hi: number) => (finite(v) ? Math.min(hi, Math.max(lo, v)) : undefined)

function controllerState(v: unknown): ControllerState | undefined {
  const from = v as Partial<ControllerState> | null
  if (!from || typeof from !== 'object') return undefined
  const state = emptyControllerState()
  state.connected = from.connected === true
  for (const k of Object.keys(state.buttons) as Array<keyof ControllerState['buttons']>) state.buttons[k] = within(from.buttons?.[k], 0, 1) ?? 0
  for (const k of Object.keys(state.axes) as Array<keyof ControllerState['axes']>) state.axes[k] = within(from.axes?.[k], -1, 1) ?? 0
  return state
}

/** What's played, not set: each value as it must be (undefined: refused). Scenes leave these out. */
const PLAYED: Readonly<Record<string, Readonly<Record<string, (v: unknown) => unknown>>>> = {
  trigger: { value: bool },
  keyboard: { note: (v) => (Number.isInteger(v) ? within(v, 0, 127) : undefined), velocity: (v) => within(v, 0, 127), gate: bool, noteOn: bool },
  'gamepad-visual': { interactive: controllerState },
}

/** Longest text, list or option a phone may set. */
const MAX_LENGTH = 10_000

/** A value a phone sent for a control, as the control can hold it; undefined when it can't. */
export function acceptable(control: Pick<ControlDefinition, 'type' | 'props'>, value: unknown): unknown {
  const props = control.props ?? {}
  switch (control.type) {
    case 'slider':
    case 'number':
      return within(value, finite(props.min) ? props.min : -Infinity, finite(props.max) ? props.max : Infinity)
    case 'toggle':
      return bool(value)
    case 'select': {
      if (typeof value !== 'string' && typeof value !== 'boolean' && !finite(value)) return undefined
      const options = Array.isArray(props.options) ? props.options : null
      if (!options || props.deviceType) return undefined
      return options.some((o) => (o && typeof o === 'object' ? (o as { value?: unknown }).value : o) === value) ? value : undefined
    }
    case 'text':
    case 'color':
      return typeof value === 'string' && value.length <= MAX_LENGTH ? value : undefined
    case 'gradient':
    case 'curve':
      return Array.isArray(value) && JSON.stringify(value).length <= MAX_LENGTH ? value : undefined
    case 'data': // a wavetable's samples
      return Array.isArray(value) && value.length <= 4096 && value.every(finite) ? value : undefined
    default:
      return undefined
  }
}

interface Tile {
  node: FlowState['nodes'][number]
  type: string
  definition: NodeDefinition | undefined
  /** The controls its tiles set. */
  sets: ControlDefinition[]
}

function tilesOf(flow: FlowState): { tiles: Map<string, Tile>; exposed: ExposedControl[]; layout: ControlLayout[] } {
  const nodes = useNodesStore()
  const panel = useControlPanelStore()
  const layout = panel.tilesIn(flow.id).map(({ flowId: _, ...l }) => l)
  const hidden = new Set(layout.filter((l) => l.hidden).map((l) => l.nodeId))
  const tiles = new Map<string, Tile>()
  const byId = new Map(flow.nodes.map((n) => [n.id, n]))
  const tile = (node: Tile['node']): Tile => {
    let t = tiles.get(node.id)
    if (!t) {
      const type = String(node.data?.nodeType)
      tiles.set(node.id, (t = { node, type, definition: nodes.getDefinition(type), sets: [] }))
    }
    return t
  }
  const add = (t: Tile, control: ControlDefinition | undefined) => {
    if (control && isPresettable(control, t.type) && !t.sets.some((c) => c.id === control.id)) t.sets.push(control)
  }
  for (const node of flow.nodes) {
    const type = String(node.data?.nodeType)
    const definition = nodes.getDefinition(type)
    if (!definition?.performance || definition.performance.drawnHere || hidden.has(node.id)) continue
    const t = tile(node)
    for (const id of tileControls(definition)) {
      const control = definition.controls.find((c) => c.id === id)
      // A built-in's own tile draws what it sets; anything else is drawn as a control.
      if (control && (panelTile(type) || DRAWN.has(control.type))) add(t, control)
    }
  }
  const exposed = panel.exposedIn(flow.id).flatMap(({ flowId: _, ...e }) => {
    const node = byId.get(e.nodeId)
    if (!node || hidden.has(e.id)) return []
    const data = node.data as Values
    const control = effectiveControls(nodes.getDefinition(String(data.nodeType)), data).find((c) => c.id === e.controlId)
    if (!control || !DRAWN.has(control.type) || control.props?.deviceType || !isPresettable(control, String(data.nodeType))) return []
    add(tile(node), control)
    return [e]
  })
  const shown = new Set<string>([...tiles.keys(), ...exposed.map((e) => e.id)])
  return { tiles, exposed, layout: layout.filter((l) => shown.has(l.nodeId) && !l.hidden) }
}

/** The values of a node its tiles show. */
function shownValues(t: Tile): Values {
  const data = t.node.data as Values
  const out: Values = {}
  for (const c of t.sets) out[c.id] = data[c.id] ?? c.default
  // What its tile reads besides: a built-in's alone, since any other node's could name a key.
  for (const id of (panelTile(t.type) && t.definition?.performance?.shows) || []) {
    out[id] = data[id] ?? t.definition?.controls.find((c) => c.id === id)?.default
  }
  for (const id of Object.keys(PLAYED[t.type] ?? {})) if (data[id] !== undefined) out[id] = data[id]
  return out
}

/** Whether a node's value is played (a press, a key held) rather than set. */
export const isPlayed = (type: string, id: string): boolean => Object.hasOwn(PLAYED[type] ?? {}, id)

/** What lets go of what `values` hold on a node of this type; null when they hold nothing. */
export function letGo(type: string, values: Values): Values | null {
  if (type === 'trigger') return values.value === true ? { value: false } : null
  if (type === 'keyboard') return values.gate === true ? { gate: false, noteOn: false } : null
  const pad = type === 'gamepad-visual' ? (values.interactive as ControllerState | undefined) : undefined
  if (!pad) return null
  const down = [...Object.values(pad.buttons), ...Object.values(pad.axes)].some((v) => v !== 0)
  return down ? { interactive: { ...emptyControllerState(), connected: pad.connected } } : null
}

/** A tile's declaration, less its layout: that may hold widgets a phone can't draw, so it shows each control on its own. */
function sharedPerformance({ size, accent, output }: NodePerformance): NodePerformance {
  return { size, accent, output }
}

/** The open flow's panel as phones see it, or null with no flow open. */
export function sharedPanel(): Shared | null {
  const flow = useFlowsStore().activeFlow
  if (!flow) return null
  const { tiles, exposed, layout } = tilesOf(flow)
  const nodes = new Map<string, SharedNode>()
  const definitions = new Map<string, NodeDefinition>()
  for (const [id, t] of tiles) {
    const name = t.definition?.name ?? t.type
    nodes.set(id, { id, type: t.type, data: { label: t.node.data?.label ?? name, ...shownValues(t) } })
    const def = definitions.get(t.type)
    const controls = [...(def?.controls ?? []), ...t.sets.filter((c) => !def?.controls.some((d) => d.id === c.id))]
    definitions.set(t.type, {
      id: t.type, name, version: '1.0.0', category: t.definition?.category ?? 'inputs', description: '', icon: '', platforms: ['web'],
      inputs: [], outputs: [], controls,
      ...(t.definition?.performance ? { performance: sharedPerformance(t.definition.performance) } : {}),
    })
  }
  return {
    panel: {
      flow: flow.id, name: flow.name, nodes: [...nodes.keys()], layout, exposed,
      scenes: (flow.scenes ?? []).map(({ id, name }) => ({ id, name })),
    },
    nodes, definitions,
  }
}

/** What of `values` a phone may set on a node of the open flow, each as its control can hold it. */
export function allowed(flowId: string, nodeId: string, values: unknown): Values {
  const flow = useFlowsStore().activeFlow
  if (!flow || flow.id !== flowId || !values || typeof values !== 'object') return {}
  const t = tilesOf(flow).tiles.get(nodeId)
  if (!t) return {}
  const out: Values = {}
  for (const [id, value] of Object.entries(values)) {
    const played = isPlayed(t.type, id) ? PLAYED[t.type][id] : undefined
    const control = t.sets.find((c) => c.id === id)
    const ok = played ? played(value) : control ? acceptable(control, value) : undefined
    if (ok !== undefined) out[id] = ok
  }
  return out
}
