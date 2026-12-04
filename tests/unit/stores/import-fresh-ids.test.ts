/**
 * Re-importing a flow that is already open (audit 2026-12-03 #16): the copy's nodes get new ids,
 * with its wires, Control Panel entries and tiles, scenes, bindings, motions and subflow ports
 * pointed at them, so the original keeps its own Control Panel and nothing is shared. A flow whose
 * nodes aren't open keeps its ids.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore, type FlowState } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useControlPanelStore } from '@/stores/controlPanel'
import { allNodes } from '@/registry'
import type { ControlBinding } from '@/services/input/bindings'

let flows: ReturnType<typeof useFlowsStore>
let ui: ReturnType<typeof useControlPanelStore>
beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
  ui = useControlPanelStore()
  ui.exposedControls = []
  ui.controlPanelLayout = []
})

/** A flow with a wire, a Control Panel entry and tiles, a scene, a binding, a motion and a subflow instance with a parameter. */
function build() {
  const sub = flows.createSubflow('Gain stage')
  const port = flows.addSubflowInput(sub.id, 'Gain', 'number')!
  const flow = flows.createFlow('Original')
  const slider = flows.addNode('slider', { x: 0, y: 0 })!
  const add = flows.addNode('add', { x: 200, y: 0 })!
  flows.addEdge(slider.id, 'value', add.id, 'a')
  flows.addNode('subflow', { x: 0, y: 200 }, { subflowId: sub.id, [port.id]: 3 })
  flows.addNode('catch-errors', { x: 400, y: 200 }, { nodes: `Webcam, ${add.id.toUpperCase()}\nnot-a-node` })
  ui.exposeControl(slider.id, 'value', 'Level')
  ui.updateControlLayout(`${slider.id}:value`, { x: 1, y: 2, w: 2, h: 1 })
  ui.updateControlLayout(add.id, { x: 4, y: 0, w: 3, h: 3 })
  flow.scenes = [{ id: 'sc1', name: 'Loud', values: { [slider.id]: { value: 0.9 } } }]
  flow.bindings = [{ id: 'b1', nodeId: slider.id, controlId: 'value', source: { kind: 'midi', device: '', channel: 0, type: 'cc', number: 7 } } as ControlBinding]
  flow.motions = [{ id: 'm1', nodeId: slider.id, controlId: 'value', points: [[0, 0], [1, 1]], length: 2 }]
  ui.persistControlPanel()
  return { flow, sub, port, slider, add }
}

const snapshot = (f: FlowState) =>
  JSON.parse(JSON.stringify({ nodes: f.nodes, edges: f.edges, controlPanel: f.controlPanel, scenes: f.scenes, bindings: f.bindings, motions: f.motions, ins: f.subflowInputs }))

describe('re-importing a flow that is open', () => {
  it('gives the copy its own node ids and leaves the original, Control Panel included, as it was', () => {
    const { flow, sub, port, slider } = build()
    const before = snapshot(flow)
    const subBefore = snapshot(sub)
    expect(flow.controlPanel?.exposed).toHaveLength(1)

    const report = flows.importFlows(flows.exportFlow(flow.id), { codePolicy: 'trust' })
    expect(report.success).toBe(true)
    ui.syncControlPanelFromFlows() // as persistence does when flows are added
    const copy = flows.getFlowById(report.flowIds![0])!
    const subCopy = flows.getFlowById(report.flowIds![1])!

    // The original and its subflow: untouched, Control Panel still theirs.
    expect(snapshot(flow)).toEqual(before)
    expect(snapshot(sub)).toEqual(subBefore)

    // The copy: no node id shared, and everything naming a node names one of its own.
    const ids = new Set(copy.nodes.map((n) => n.id))
    expect(copy.nodes.some((n) => flow.nodes.some((o) => o.id === n.id))).toBe(false)
    expect(copy.edges).toHaveLength(1)
    expect(ids.has(copy.edges[0].source) && ids.has(copy.edges[0].target)).toBe(true)
    expect(copy.edges[0].id).not.toBe(flow.edges[0].id)
    const copySlider = copy.nodes.find((n) => n.data?.nodeType === 'slider')!.id
    expect(copy.controlPanel!.exposed).toEqual([{ ...flow.controlPanel!.exposed[0], id: `${copySlider}:value`, nodeId: copySlider }])
    const copyAdd = copy.nodes.find((n) => n.data?.nodeType === 'add')!.id
    expect(copy.controlPanel!.layout.map((l) => l.nodeId).sort()).toEqual([`${copySlider}:value`, copyAdd].sort())
    expect(copy.scenes).toEqual([{ id: 'sc1', name: 'Loud', values: { [copySlider]: { value: 0.9 } } }])
    expect(copy.bindings!.map((b) => b.nodeId)).toEqual([copySlider])
    expect(copy.bindings![0].id).not.toBe('b1')
    expect(copy.motions!.map((m) => m.nodeId)).toEqual([copySlider])
    // A copied Catch Errors watches the copy's node it named (matched in any case, as it matches).
    expect(copy.nodes.find((n) => n.data?.nodeType === 'catch-errors')!.data.nodes).toBe(`Webcam, ${copyAdd}\nnot-a-node`)

    // Its subflow instance runs the copied subflow, whose port names the copy's own input node; the
    // instance's parameter (keyed by the port id) is kept.
    const inst = copy.nodes.find((n) => n.data?.nodeType === 'subflow')!
    expect(inst.data.subflowId).toBe(subCopy.id)
    expect(inst.data[port.id]).toBe(3)
    expect(subCopy.subflowInputs.map((p) => p.id)).toEqual([port.id])
    expect(subCopy.nodes.map((n) => n.id)).toContain(subCopy.subflowInputs[0].nodeId)
    expect(subCopy.subflowInputs[0].nodeId).not.toBe(sub.subflowInputs[0].nodeId)

    // The working set holds both panels, each owned by its own flow.
    expect(ui.exposedControls.map((c) => c.nodeId).sort()).toEqual([slider.id, copySlider].sort())
  })

  it('does the same for a single-flow import', () => {
    flows.createFlow('Solo')
    const slider = flows.addNode('slider', { x: 0, y: 0 })!
    ui.exposeControl(slider.id, 'value', 'Level')
    ui.persistControlPanel()
    const original = flows.activeFlow!
    const before = snapshot(original)
    const copy = flows.importFlow(flows.exportFlow(original.id))!
    ui.syncControlPanelFromFlows()
    expect(snapshot(original)).toEqual(before)
    expect(copy.nodes[0].id).not.toBe(slider.id)
    expect(copy.controlPanel!.exposed[0].nodeId).toBe(copy.nodes[0].id)
  })

  it('points a duplicated Catch Errors at the copy\'s nodes', () => {
    const { flow, add } = build()
    const copy = flows.duplicateFlow(flow.id)!
    const copyAdd = copy.nodes.find((n) => n.data?.nodeType === 'add')!.id
    expect(copy.nodes.find((n) => n.data?.nodeType === 'catch-errors')!.data.nodes).toBe(`Webcam, ${copyAdd}\nnot-a-node`)
    expect(flow.nodes.find((n) => n.data?.nodeType === 'catch-errors')!.data.nodes).toBe(`Webcam, ${add.id.toUpperCase()}\nnot-a-node`)
  })

  it("renames a Watch entry naming a node inside the file's subflow, through its instance", () => {
    const { flow, sub } = build()
    const inst = flow.nodes.find((n) => n.data?.nodeType === 'subflow')!.id
    const inner = sub.subflowInputs[0].nodeId
    const watch = flow.nodes.find((n) => n.data?.nodeType === 'catch-errors')!
    watch.data = { ...watch.data, nodes: `${inst}/${inner}, ${inst}#1/${inner}` }
    const report = flows.importFlows(flows.exportFlow(flow.id), { codePolicy: 'trust' })
    const copy = flows.getFlowById(report.flowIds![0])!
    const subCopy = flows.getFlowById(report.flowIds![1])!
    const copyInst = copy.nodes.find((n) => n.data?.nodeType === 'subflow')!.id
    const copyInner = subCopy.subflowInputs[0].nodeId
    expect(copy.nodes.find((n) => n.data?.nodeType === 'catch-errors')!.data.nodes).toBe(`${copyInst}/${copyInner}, ${copyInst}#1/${copyInner}`)
  })

  it('opens the copy a file meant, importing the same file again (the Starter Flow)', () => {
    const { flow } = build()
    const json = flows.exportFlow(flow.id)
    const first = flows.importFlows(json, { codePolicy: 'trust' })
    expect(flows.activeFlowId).toBe(first.flowIds![0])
    const second = flows.importFlows(json, { codePolicy: 'trust' })
    expect(flows.activeFlowId).toBe(second.flowIds![0])
    expect(new Set(flows.flows.map((f) => f.id)).size).toBe(flows.flows.length)
  })

  it('gives each flow its own id when a file holds one id twice', () => {
    flows.createFlow('Twice')
    flows.addNode('slider', { x: 0, y: 0 })
    const one = JSON.parse(flows.exportFlow(flows.activeFlowId!))
    setActivePinia(createPinia())
    const fresh = useFlowsStore()
    const file = { format: one.format, formatVersion: one.formatVersion, activeFlowId: one.flow.id, exportedFlows: [one, JSON.parse(JSON.stringify(one))] }
    const report = fresh.importFlows(JSON.stringify(file), { codePolicy: 'trust' })
    expect(report.success).toBe(true)
    expect(new Set(fresh.flows.map((f) => f.id)).size).toBe(2)
    expect(new Set(fresh.flows.flatMap((f) => f.nodes.map((n) => n.id))).size).toBe(2)
    expect(fresh.activeFlowId).toBe(one.flow.id) // the first keeps it
  })

  it('keeps the ids of a flow whose nodes are not open (a backup into an empty library)', () => {
    const { flow, slider } = build()
    const json = flows.exportFlow(flow.id)
    setActivePinia(createPinia())
    const fresh = useFlowsStore()
    const report = fresh.importFlows(json, { codePolicy: 'trust' })
    const back = fresh.getFlowById(report.flowIds![0])!
    expect(back.nodes.map((n) => n.id)).toContain(slider.id)
    expect(back.controlPanel!.exposed[0].nodeId).toBe(slider.id)
  })
})
