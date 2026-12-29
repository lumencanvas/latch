/**
 * Subflow instances in the store: typed ports from Ctrl+G, ports kept in step with the subflow,
 * and (end to end through the real flows store) grouping nodes into a subflow doesn't change what
 * the flow computes.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'

let flows: ReturnType<typeof useFlowsStore>
beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
  flows.setActiveFlow(flows.createFlow('Main').id)
})
afterEach(() => vi.restoreAllMocks())

/** c(5) → add(+2) → mul(×3) → out add(+0) ; returns ids. */
function buildChain() {
  const c = flows.addNode('constant', { x: 0, y: 0 }, { value: 5 })!
  const add = flows.addNode('add', { x: 200, y: 0 }, { b: 2 })!
  const mul = flows.addNode('multiply', { x: 400, y: 0 }, { b: 3 })!
  const out = flows.addNode('add', { x: 600, y: 0 }, { b: 0 })!
  flows.addEdge(c.id, 'value', add.id, 'a')
  flows.addEdge(add.id, 'result', mul.id, 'a')
  flows.addEdge(mul.id, 'result', out.id, 'a')
  return { c, add, mul, out }
}

async function runActive(frames = 1): Promise<ExecutionEngine> {
  const engine = new ExecutionEngine(engineApp()) // resolves subflows from the flows store, as in the app
  for (const [type, fn] of Object.entries(builtinExecutors)) engine.registerExecutor(type, fn)
  engine.registerLifecycles(collectedLifecycles())
  engine.updateGraph(flows.activeFlow!.nodes, flows.activeFlow!.edges)
  let t = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => (t += 16))
  for (let i = 0; i < frames; i++) await engine.executeFrame()
  return engine
}

describe('subflow instances', () => {
  it('grouping nodes into a subflow (Ctrl+G) gives the same result, through typed ports', async () => {
    const { add, mul, out } = buildChain()
    const before = await runActive()
    expect(before.getNodeOutputs(out.id)?.get('result')).toBe(21)
    before.stop()

    const made = flows.createSubflowFromSelection([add.id, mul.id], 'Scale')!
    const inst = flows.activeFlow!.nodes.find((n) => n.id === made.instanceNodeId)!
    expect(inst.data._dynamicInputs).toEqual([{ id: made.subflow.subflowInputs[0].id, type: 'number', label: 'A' }])
    expect(inst.data._dynamicOutputs).toEqual([{ id: made.subflow.subflowOutputs[0].id, type: 'number', label: 'Result' }])

    // The port nodes sit beside the nodes they connect to, not on top of them.
    const xs = (type: string) => made.subflow.nodes.filter((n) => n.data?.nodeType === type).map((n) => n.position.x)
    const inner = made.subflow.nodes.filter((n) => !String(n.data?.nodeType).startsWith('subflow-')).map((n) => n.position.x)
    expect(Math.max(...xs('subflow-input')) + 300).toBeLessThanOrEqual(Math.min(...inner))
    expect(Math.min(...xs('subflow-output'))).toBeGreaterThanOrEqual(Math.max(...inner) + 300)

    const after = await runActive()
    expect(after.getNodeOutputs(out.id)?.get('result')).toBe(21)
    expect(after.getNodeOutputs(made.instanceNodeId)?.get(made.subflow.subflowOutputs[0].id)).toBe(21)
    after.stop()
  })

  it('keeps instance ports in step with the subflow, and drops wires to removed ports only', () => {
    const { add, mul } = buildChain()
    const made = flows.createSubflowFromSelection([add.id, mul.id], 'Scale')!
    const sub = made.subflow
    const instId = made.instanceNodeId
    const inst = () => flows.activeFlow!.nodes.find((n) => n.id === instId)!
    const edgesOf = () => flows.activeFlow!.edges.filter((e) => e.source === instId || e.target === instId)
    expect(edgesOf()).toHaveLength(2)

    // A new port shows up; a renamed one is relabelled.
    flows.addSubflowInput(sub.id, 'Gain', 'number')
    flows.updateSubflowPort(sub.id, sub.subflowInputs[0].id, { name: 'Amount' })
    expect(flows.syncSubflowInstances()).toEqual({ updated: 1, pruned: 0 })
    expect((inst().data._dynamicInputs as Array<{ label: string }>).map((p) => p.label)).toEqual(['Amount', 'Gain'])

    // A removed port takes its wire with it.
    flows.removeSubflowPort(sub.id, sub.subflowOutputs[0].id, false)
    expect(flows.syncSubflowInstances()).toEqual({ updated: 1, pruned: 1 })
    expect(edgesOf()).toHaveLength(1)

    // A missing subflow leaves the instance and its wires alone (it may come back).
    flows.flows = flows.flows.filter((f) => f.id !== sub.id)
    expect(flows.syncSubflowInstances()).toEqual({ updated: 0, pruned: 0 })
    expect(edgesOf()).toHaveLength(1)
  })

  it('two wires into a "takes several wires" input stay two ports (both reach the scene)', () => {
    const a = flows.addNode('mesh-3d', { x: 0, y: 0 })!
    const b = flows.addNode('mesh-3d', { x: 0, y: 200 })!
    const scene = flows.addNode('scene-3d', { x: 300, y: 0 })!
    flows.addEdge(a.id, 'object', scene.id, 'objects')
    flows.addEdge(b.id, 'object', scene.id, 'objects')
    const made = flows.createSubflowFromSelection([scene.id], 'Scene')!
    expect(made.subflow.subflowInputs).toHaveLength(2)
    const inner = made.subflow.edges.filter((e) => e.targetHandle === 'objects')
    expect(inner).toHaveLength(2)
  })

  it('a flow is exported with the subflows it uses, and imports twice without the copies crossing', async () => {
    const plain = flows.createFlow('Plain')
    expect(JSON.parse(flows.exportFlow(plain.id)).flow?.name).toBe('Plain') // no subflows: a single document

    flows.setActiveFlow(flows.flows[0].id)
    const { add, mul } = buildChain()
    const made = flows.createSubflowFromSelection([add.id, mul.id], 'Scale')!
    const main = flows.activeFlow!
    const file = JSON.parse(flows.exportFlow(main.id))
    expect(file.exportedFlows.map((d: { flow: { name: string; kind: string } }) => [d.flow.name, d.flow.kind])).toEqual([['Main', 'main'], ['Scale', 'subflow']])

    const r1 = flows.importFlows(JSON.stringify(file), { codePolicy: 'trust' }) // same ids: re-id'd
    const r2 = flows.importFlows(JSON.stringify(file), { codePolicy: 'trust' })
    const subOf = (flowId: string) => flows.getFlowById(flowId)!.nodes.find((n) => n.data?.nodeType === 'subflow')!.data.subflowId
    const [m1, s1] = r1.flowIds!
    const [m2, s2] = r2.flowIds!
    expect([subOf(m1), subOf(m2)]).toEqual([s1, s2])
    expect(new Set([made.subflow.id, s1, s2]).size).toBe(3)

    flows.setActiveFlow(m2)
    flows.syncSubflowInstances()
    const engine = await runActive()
    const out = flows.activeFlow!.nodes.find((n) => n.data?.nodeType === 'add' && n.data.b === 0)!
    expect(engine.getNodeOutputs(out.id)?.get('result')).toBe(21)
    engine.stop()
  })

  it('number, text and on/off ports become the instance\'s own controls (phase 6); others don\'t', async () => {
    const sub = flows.createSubflow('Params')
    const num = flows.addSubflowInput(sub.id, 'Gain', 'number')!
    const txt = flows.addSubflowInput(sub.id, 'Label', 'string')!
    flows.addSubflowInput(sub.id, 'On', 'boolean')
    flows.addSubflowInput(sub.id, 'Picture', 'texture')
    // The subflow's Default for Gain is 2.5.
    const gainNode = sub.nodes.find((n) => n.data?.portId === num.id)!
    gainNode.data = { ...gainNode.data, defaultValue: '2.5' }
    const inst = flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: sub.id })!
    flows.syncSubflowInstances()
    const node = flows.activeFlow!.nodes.find((n) => n.id === inst.id)!
    const ctl = node.data._dynamicControls as Array<{ id: string; type: string; label: string; default: unknown }>
    expect(ctl.map((c) => [c.label, c.type, c.default])).toEqual([['Gain', 'number', 2.5], ['Label', 'text', ''], ['On', 'toggle', false]])
    expect(ctl.map((c) => c.id)).toEqual([num.id, txt.id, expect.any(String)]) // keyed by the port, like the input
  })

  it('a parameter with no Default starts empty, not at a 0 it doesn\'t use', () => {
    const sub = flows.createSubflow('NoDefault')
    flows.addSubflowInput(sub.id, 'Speed', 'number')
    const inst = flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: sub.id })!
    flows.syncSubflowInstances()
    const c = (flows.activeFlow!.nodes.find((n) => n.id === inst.id)!.data._dynamicControls as Array<{ default: unknown; props?: { placeholder?: string } }>)[0]
    expect(c.default).toBeUndefined()
    expect(c.props?.placeholder).toBe("inner node's own")
  })

  it('unpacking keeps what an unwired port gave: the instance\'s value, else the Default', async () => {
    const { add, mul, out } = buildChain()
    const before = (await runActive(2)).getNodeOutputs(out.id)?.get('result')
    // Pack add + mul: the wire from the Constant becomes the instance's input port.
    const r = flows.createSubflowFromSelection([add.id, mul.id], 'Chain')!
    const sub = flows.getFlowById(r.subflow.id)!
    const port = sub.subflowInputs[0]
    flows.syncSubflowInstances()
    // Unwire the port and give the instance its own value instead (5, as the Constant gave).
    const flow = flows.activeFlow!
    flow.edges = flow.edges.filter((e) => !(e.target === r.instanceNodeId && e.targetHandle === port.id))
    const inst = flow.nodes.find((n) => n.id === r.instanceNodeId)!
    inst.data = { ...inst.data, [port.id]: 5 }
    expect(port.type).toBe('number')
    expect((await runActive(2)).getNodeOutputs(out.id)?.get('result')).toBe(before)
    flows.unpackSubflowInstance(r.instanceNodeId)
    const k = flows.activeFlow!.nodes.find((n) => n.data?.nodeType === 'constant' && n.data?.label === port.name)
    expect(k?.data.value).toBe(5)
    expect((await runActive(2)).getNodeOutputs(out.id)?.get('result')).toBe(before) // (5 + 2) × 3 + 0 = 21
  })
})
