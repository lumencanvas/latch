/**
 * The computer's Control Panel on a phone: the stores the panel reads, holding only what the
 * computer shared, and what the panel does to them sent back. The panel itself (ControlPanelView)
 * doesn't know: it moves a fader in its flow, as ever, and hears about the computer's changes there.
 */
import { shallowRef } from 'vue'
import { useControlPanelStore } from '@/stores/controlPanel'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { usePresetsStore } from '@/stores/presets'
import { useRuntimeStore } from '@/stores/runtime'
import { isPlayed, type SharedNode, type SharedPanel } from '@/services/remote/share'
import type { FromComputer, FromPhone } from '@/services/remote/protocol'
import type { ControllerState } from '@/services/input/controllerState'

type Values = Record<string, unknown>

const nodeData = (n: SharedNode): Values => ({ ...n.data, nodeType: n.type })
const same = (a: unknown, b: unknown) => a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))

export function createMirror(send: (key: string | null, m: FromPhone) => void) {
  const flows = useFlowsStore()
  const nodes = useNodesStore()
  const controlPanel = useControlPanelStore()
  const presets = usePresetsStore()
  const runtime = useRuntimeStore()
  /** Told of, by id: a panel's nodes come before it. */
  const told = new Map<string, SharedNode>()
  /** What the computer shows: undefined until it says, null with no flow open there. */
  const panel = shallowRef<SharedPanel | null | undefined>(undefined)
  let morphing = false
  let frame = 0

  const nodeOf = (id: string) => flows.activeFlow?.nodes.find((n) => n.id === id)

  function show(next: SharedPanel | null): void {
    if (!next) {
      flows.flows = []
      flows.activeFlowId = null
    } else {
      if (flows.activeFlowId !== next.flow) {
        flows.flows = []
        flows.createFlow(next.name)
        flows.flows[0].id = next.flow
        flows.activeFlowId = next.flow
      }
      const flow = flows.flows[0]
      flow.name = next.name
      const had = new Map(flow.nodes.map((n) => [n.id, n]))
      flow.nodes = next.nodes.flatMap((id) => {
        const n = told.get(id)
        return had.get(id) ?? (n ? { id, type: 'custom', position: { x: 0, y: 0 }, data: nodeData(n) } : [])
      })
      // Recalled there; here, a name to press.
      flow.scenes = next.scenes.map((s) => ({ ...s, values: {} }))
      const flowId = next.flow
      // A tile the computer hasn't placed (its panel was never opened) keeps the place it has here.
      const placed = new Set(next.layout.map((l) => l.nodeId))
      const tiles = new Set([...next.nodes, ...next.exposed.map((e) => e.id)])
      const mine = controlPanel.tilesIn(flowId).filter((l) => tiles.has(l.nodeId) && !placed.has(l.nodeId))
      controlPanel.exposedControls = next.exposed.map((e) => ({ ...e, flowId }))
      controlPanel.controlPanelLayout = [...next.layout.map((l) => ({ ...l, flowId })), ...mine]
      for (const id of [...told.keys()]) if (!next.nodes.includes(id)) told.delete(id)
    }
    panel.value = next
  }

  /** The panel times a Keyboard's Note On by frames of the flow, which runs elsewhere. */
  function countFrames(): void {
    runtime.incrementFrameCount()
    frame = requestAnimationFrame(countFrames)
  }

  function take(m: FromComputer): void {
    switch (m.t) {
      case 'definition':
        nodes.register(m.definition)
        return
      case 'node': {
        told.set(m.node.id, m.node)
        const n = nodeOf(m.node.id)
        if (n) n.data = nodeData(m.node)
        return
      }
      case 'panel':
        return show(m.panel)
      case 'value': {
        const t = told.get(m.node)
        if (t) t.data = { ...t.data, [m.control]: m.value }
        const n = nodeOf(m.node)
        if (n) n.data = { ...n.data, [m.control]: m.value }
        return
      }
      case 'live':
        runtime.updateNodeMetrics(m.node, { outputValues: m.values })
        return
      case 'playing':
        if (m.on !== runtime.isRunning) {
          cancelAnimationFrame(frame)
          if (m.on) {
            runtime.start()
            countFrames()
          } else {
            runtime.stop()
          }
        }
        runtime.setFps(m.fps)
    }
  }

  // ── What the panel does ─────────────────────────────────────────────────────────────────────────

  function sent(id: string, before: Values, values: Values): void {
    const flow = flows.activeFlowId
    if (!flow) return
    const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => !same(before[k], v)))
    const ids = Object.keys(changed)
    if (!ids.length) return
    const type = String(before.nodeType)
    let key: string | null = `${id}:${ids.sort().join()}`
    if (ids.some((k) => isPlayed(type, k))) {
      // Each press counts. A gamepad's stick is where it is; its buttons are presses.
      const buttons = (v: unknown) => (v as ControllerState | undefined)?.buttons
      if (type !== 'gamepad-visual' || !same(buttons(before.interactive), buttons(changed.interactive))) key = null
    }
    send(key, { t: 'set', flow, node: id, values: changed })
  }

  const stops = [
    flows.$onAction(({ name, args, after }) => {
      if (name !== 'updateNodeData') return
      const [id, values] = args as [string, Values]
      const before = { ...(nodeOf(id)?.data as Values | undefined) }
      after(() => sent(id, before, values))
    }),
    presets.$onAction(({ name, args }) => {
      const flow = flows.activeFlowId
      if (!flow) return
      if (name === 'recallScene') send(null, { t: 'scene', flow, id: args[0] as string })
      if (name === 'morph') {
        morphing = true
        const [a, b, amount] = args as [string, string, number]
        send('morph', { t: 'morph', flow, a, b, amount })
      }
      if (name === 'releaseMorph' && morphing) {
        morphing = false
        if (args[0] !== false) send(null, { t: 'morphed', flow })
      }
    }),
  ]

  return {
    panel,
    take,
    stop() {
      cancelAnimationFrame(frame)
      for (const s of stops) s()
    },
  }
}
