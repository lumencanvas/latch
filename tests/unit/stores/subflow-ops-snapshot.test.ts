/**
 * What the flows store's subflow actions do (REFACTOR_PLAN 3.1, characterization before moving them
 * out of the store): grouping nodes into a subflow, port edits, keeping ports and instances in step,
 * a Replicator's list outputs, and unpacking. Ids come from a counter, so every snapshot is exact:
 * a move that changes an id, a position, a wire, a flag or the order of anything shows here.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore, syncSubflowPorts, type FlowState } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'

const ids = vi.hoisted(() => ({ n: 0 }))
vi.mock('nanoid', () => ({ nanoid: () => `n${++ids.n}` }))

let flows: ReturnType<typeof useFlowsStore>
beforeEach(() => {
  ids.n = 0
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
})

/** Every flow, without the clock (createdAt/updatedAt): the rest is exact. */
const state = () =>
  JSON.parse(JSON.stringify(flows.flows, (k, v) => (k === 'createdAt' || k === 'updatedAt' ? undefined : v))) as FlowState[]

/**
 * Main: c(5) → add → mul → out, a textbox into String Length, two meshes into one Scene's
 * "takes several wires" input. Grouped: add, mul, String Length, Scene.
 */
function build() {
  const main = flows.createFlow('Main')
  const c = flows.addNode('constant', { x: 0, y: 0 }, { value: 5 })!
  const add = flows.addNode('add', { x: 200, y: 10 }, { b: 2 })!
  const mul = flows.addNode('multiply', { x: 400, y: -20 }, { b: 3 })!
  const out = flows.addNode('add', { x: 600, y: 0 }, { b: 0 })!
  const tb = flows.addNode('textbox', { x: 0, y: 300 }, { text: 'hi' })!
  const len = flows.addNode('string-length', { x: 250, y: 300 })!
  const m1 = flows.addNode('mesh-3d', { x: 0, y: 500 })!
  const m2 = flows.addNode('mesh-3d', { x: 0, y: 700 })!
  const sc = flows.addNode('scene-3d', { x: 300, y: 600 })!
  flows.addEdge(c.id, 'value', add.id, 'a')
  flows.addEdge(add.id, 'result', mul.id, 'a')
  flows.addEdge(mul.id, 'result', out.id, 'a')
  flows.addEdge(tb.id, 'text', len.id, 'input')
  flows.addEdge(len.id, 'length', out.id, 'b')
  flows.addEdge(m1.id, 'object', sc.id, 'objects')
  flows.addEdge(m2.id, 'object', sc.id, 'objects')
  return { main, c, add, mul, out, tb, len, m1, m2, sc }
}

describe('subflow actions, exactly', () => {
  it('group, edit ports, sync, Replicator, unpack', () => {
    const { main, add, mul, len, sc } = build()

    // Group into a subflow.
    const made = flows.createSubflowFromSelection([add.id, mul.id, len.id, sc.id], 'Group')!
    expect({ made: { subflow: made.subflow.id, instance: made.instanceNodeId }, active: flows.activeFlowId }).toMatchSnapshot('grouped: result')
    expect(state()).toMatchSnapshot('grouped: flows')
    const sub = made.subflow

    // Port edits on the subflow, then instances brought in step.
    const extra = flows.addSubflowInput(sub.id, 'Extra', 'number')!
    const side = flows.addSubflowOutput(sub.id, 'Side', 'texture')!
    flows.updateSubflowPort(sub.id, extra.id, { name: 'Amount' })
    flows.updateSubflowPort(sub.id, side.id, { type: 'any' })
    flows.updateSubflowPort(sub.id, 'nope', { name: 'x' })
    expect({ extra, side, sync: flows.syncSubflowInstances() }).toMatchSnapshot('ports added: result')
    expect(state()).toMatchSnapshot('ports added: flows')

    // Removing the port the constant fed drops the instance's wire from it on the next sync.
    const fedByC = sub.subflowInputs[0].id
    flows.removeSubflowPort(sub.id, fedByC, true)
    flows.removeSubflowPort(sub.id, 'nope', true)
    flows.removeSubflowPort(sub.id, side.id, false)
    expect(flows.syncSubflowInstances()).toMatchSnapshot('port removed: result')
    expect(state()).toMatchSnapshot('port removed: flows')

    // A Replicator over the same subflow: its outputs are lists.
    flows.setActiveFlow(main.id)
    flows.addNode('replicator', { x: 900, y: 0 }, { subflowId: sub.id })
    expect(flows.syncSubflowInstances()).toMatchSnapshot('replicator: result')
    expect(state().find((f) => f.id === main.id)).toMatchSnapshot('replicator: main')

    // Unpack: the instance's own value for Amount and the textbox port's Default become source nodes.
    const inst = flows.activeFlow!.nodes.find((n) => n.id === made.instanceNodeId)!
    inst.data = { ...inst.data, [extra.id]: 4 }
    const textPort = sub.subflowInputs.find((p) => p.type === 'string')!
    const textPortNode = sub.nodes.find((n) => n.id === textPort.nodeId)!
    textPortNode.data = { ...textPortNode.data, defaultValue: 'fallback' }
    const amountNode = sub.nodes.find((n) => n.id === extra.nodeId)!
    const firstInner = sub.nodes.find((n) => n.data?.nodeType === 'add')!
    sub.edges.push({ id: 'amount-wire', source: amountNode.id, sourceHandle: 'value', target: firstInner.id, targetHandle: 'b' })
    flows.removeEdges(flows.activeFlow!.edges.filter((e) => e.target === made.instanceNodeId && e.targetHandle === textPort.id).map((e) => e.id))
    expect(flows.unpackSubflowInstance(made.instanceNodeId)).toMatchSnapshot('unpacked: new node ids')
    expect(state()).toMatchSnapshot('unpacked: flows')
  })

  it('ports from port nodes: dropped in by hand, copied, moved, malformed records', () => {
    const sub = flows.createSubflow('Ports')
    const a = flows.addSubflowInput(sub.id, 'A', 'number')!
    flows.addSubflowInput(sub.id, 'B', 'string')
    flows.addSubflowOutput(sub.id, 'Out')
    expect(syncSubflowPorts(sub)).toBe(false)
    // A port node dropped in by hand (no port id), above the others; a copy of A sharing its id.
    sub.nodes.push({ id: 'hand', type: 'custom', position: { x: 0, y: -100 }, data: { nodeType: 'subflow-input', label: 'Hand' } })
    const aNode = sub.nodes.find((n) => n.id === a.nodeId)!
    sub.nodes.push({ id: 'copyA', type: 'custom', position: { x: 0, y: 400 }, data: { ...aNode.data, portName: 'A copy' } })
    // Port records from a file are rebuilt: junk entries are dropped.
    sub.subflowOutputs = [null, { nope: 1 }, ...sub.subflowOutputs] as unknown as FlowState['subflowOutputs']
    const before = state()
    expect(syncSubflowPorts(sub)).toBe(true)
    expect({ ins: sub.subflowInputs, outs: sub.subflowOutputs, dirty: sub.dirty, nodes: sub.nodes }).toMatchSnapshot('ports rebuilt')
    expect(syncSubflowPorts(sub)).toBe(false)
    expect(before.find((f) => f.id === sub.id)!.subflowInputs).toHaveLength(2)
  })

  it('refuses what it should, changing nothing', () => {
    const { main, c } = build()
    const before = state()
    expect(flows.createSubflowFromSelection([], 'X')).toBeNull()
    expect(flows.createSubflowFromSelection(['missing'], 'X')).toBeNull()
    expect(flows.addSubflowInput(main.id, 'X')).toBeNull()
    expect(flows.addSubflowOutput('missing', 'X')).toBeNull()
    flows.removeSubflowPort(main.id, 'x', true)
    flows.updateSubflowPort(main.id, 'x', { name: 'y' })
    expect(flows.unpackSubflowInstance(c.id)).toBeNull()
    expect(flows.unpackSubflowInstance('missing')).toBeNull()
    const ghost = flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: 'gone' })!
    expect(flows.unpackSubflowInstance(ghost.id)).toBeNull()
    expect(flows.syncSubflowInstances()).toEqual({ updated: 0, pruned: 0 })
    flows.removeNode(ghost.id)
    expect(state()).toEqual(before)
  })
})
