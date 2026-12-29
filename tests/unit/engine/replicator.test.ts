/** Replicator (parity plan 8.1): a subflow run many times, lists split across copies, outputs gathered. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import { expandGraph, MAX_EXPANDED_NODES, type SubflowSource } from '@/engine/expandGraph'
import { useFlowsStore } from '@/stores/flows'

const node = (id: string, nodeType: string, data: Record<string, unknown> = {}): Node =>
  ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType, ...data } }) as unknown as Node
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string): Edge =>
  ({ id: `${source}.${sourceHandle}-${target}.${targetHandle}`, source, sourceHandle, target, targetHandle }) as unknown as Edge
function subflow(id: string, inner: Node[], innerEdges: Edge[]): SubflowSource {
  return {
    id,
    nodes: [node('in', 'subflow-input', { portId: 'x' }), ...inner, node('out', 'subflow-output', { portId: 'y' })],
    edges: innerEdges,
    subflowInputs: [{ id: 'x', nodeId: 'in' }],
    subflowOutputs: [{ id: 'y', nodeId: 'out' }],
  }
}
const OUT = { _dynamicOutputs: [{ id: 'y', type: 'any', label: 'y (list)' }] }
const rep = (id: string, subflowId: string, extra: Record<string, unknown> = {}) => node(id, 'replicator', { subflowId, count: 3, ...OUT, ...extra })

let flows: Record<string, SubflowSource>
let engine: ExecutionEngine
let clock = 0
const frames = async (n = 1) => { for (let i = 0; i < n; i++) { clock += 16; await engine.executeFrame() } }
const y = (id = 'R') => engine.getNodeOutputs(id)?.get('y')

beforeEach(() => {
  setActivePinia(createPinia())
  flows = {
    'plus-one': subflow('plus-one', [node('add', 'add', { b: 1 })], [edge('in', 'value', 'add', 'a'), edge('add', 'result', 'out', 'value')]),
    same: subflow('same', [], [edge('in', 'value', 'out', 'value')]),
    which: subflow('which', [node('ci', 'copy-index')], [edge('ci', 'index', 'out', 'value')]),
    along: subflow('along', [node('ci', 'copy-index')], [edge('ci', 'fraction', 'out', 'value')]),
    smoother: subflow('smoother', [node('sm', 'smooth', { factor: 0.5 })], [edge('in', 'value', 'sm', 'value'), edge('sm', 'result', 'out', 'value')]),
  }
  clock = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  engine = new ExecutionEngine(engineApp())
  for (const [type, fn] of Object.entries(builtinExecutors)) engine.registerExecutor(type, fn)
  engine.registerLifecycles(collectedLifecycles())
  engine.setSubflowResolver((id) => flows[id])
})
afterEach(() => { engine.stop(); vi.restoreAllMocks() })

describe('Replicator', () => {
  it('runs its subflow once per copy and gathers each output into a list', async () => {
    engine.updateGraph([node('c', 'constant', { value: 5 }), rep('R', 'plus-one')], [edge('c', 'value', 'R', 'x')])
    await frames(1)
    expect(y()).toEqual([6, 6, 6])
    expect(engine.getNodeOutputs('R#2/add')?.get('result')).toBe(6) // each copy is its own nodes
  })

  it('splits a wired list across the copies (round again when short); off, every copy gets it all', async () => {
    engine.updateGraph([node('c', 'constant', { value: [1, 2] }), rep('R', 'plus-one')], [edge('c', 'value', 'R', 'x')])
    await frames(1)
    expect(y()).toEqual([2, 3, 2])
    engine.updateGraph([node('c', 'constant', { value: [1, 2] }), rep('R', 'same', { spread: false })], [edge('c', 'value', 'R', 'x')])
    await frames(1)
    expect(y()).toEqual([[1, 2], [1, 2], [1, 2]])
  })

  it('Copy Index tells each copy which it is; Fraction runs 0 to 1', async () => {
    engine.updateGraph([rep('R', 'which', { count: 4 }), rep('F', 'along', { count: 5 })], [])
    await frames(1)
    expect(y()).toEqual([0, 1, 2, 3])
    expect(y('F')).toEqual([0, 0.25, 0.5, 0.75, 1])
  })

  it('nested Replicators: each Copy Index answers for the nearest one', async () => {
    flows.grid = subflow('grid', [rep('row', 'which', { count: 3 })], [edge('row', 'y', 'out', 'value')])
    engine.updateGraph([rep('R', 'grid', { count: 2 })], [])
    await frames(1)
    expect(y()).toEqual([[0, 1, 2], [0, 1, 2]])
  })

  it('each copy keeps its own state', async () => {
    engine.updateGraph([node('c', 'constant', { value: [0, 10] }), rep('R', 'smoother', { count: 2 })], [edge('c', 'value', 'R', 'x')])
    await frames(3)
    const [a, b] = y() as number[]
    expect(a).toBe(0)
    expect(b).toBeGreaterThan(5)
  })

  it('a Replicator inside a subflow, and a subflow inside a Replicator, both run', async () => {
    flows.wrap = subflow('wrap', [rep('inner', 'plus-one', { count: 2 })], [edge('in', 'value', 'inner', 'x'), edge('inner', 'y', 'out', 'value')])
    flows.nested = subflow('nested', [node('S', 'subflow', { subflowId: 'plus-one' })], [edge('in', 'value', 'S', 'x'), edge('S', 'y', 'out', 'value')])
    engine.updateGraph([
      node('c', 'constant', { value: 1 }),
      node('W', 'subflow', { subflowId: 'wrap' }),
      rep('R', 'nested', { count: 2 }),
    ], [edge('c', 'value', 'W', 'x'), edge('c', 'value', 'R', 'x')])
    await frames(1)
    expect(engine.getNodeOutputs('W')?.get('y')).toEqual([2, 2])
    expect(y()).toEqual([2, 2])
  })

  it('says why it cannot run: no subflow, or too many copies for the node budget', async () => {
    engine.updateGraph([rep('R', 'gone')], [])
    await frames(1)
    expect(String(engine.getNodeOutputs('R')?.get('_error'))).toMatch(/not found/)
    const big = subflow('big', Array.from({ length: 120 }, (_, i) => node(`n${i}`, 'constant')), [])
    const g = expandGraph([node('R', 'replicator', { subflowId: 'big', count: 64 })], [], () => big)
    expect(String(g.nodes[0].data._expandError)).toMatch(/Too big/)
    expect(g.nodes.length).toBeLessThan(MAX_EXPANDED_NODES)
  })
})

describe('Replicator in the flows store', () => {
  it("gets its subflow's ports (outputs as lists) and is exported with it", () => {
    const store = useFlowsStore()
    const main = store.createFlow('Main')
    store.setActiveFlow(main.id)
    const sub = store.createSubflow('Thing')
    store.setActiveFlow(main.id)
    sub.subflowInputs = [{ id: 'x', name: 'X', type: 'number', nodeId: 'in' }] as never
    sub.subflowOutputs = [{ id: 'y', name: 'Y', type: 'object3d', nodeId: 'out' }] as never
    sub.nodes.push(node('in', 'subflow-input', { portId: 'x', portName: 'X', portType: 'number' }), node('out', 'subflow-output', { portId: 'y', portName: 'Y', portType: 'object3d' }))
    const r = store.addNode('replicator', { x: 0, y: 0 }, { subflowId: sub.id })!
    store.syncSubflowInstances()
    const data = store.activeFlow!.nodes.find((n) => n.id === r.id)!.data
    expect(data._dynamicInputs).toEqual([{ id: 'x', type: 'number', label: 'X' }])
    expect(data._dynamicOutputs).toEqual([{ id: 'y', type: 'any', label: 'Y (list)' }])
    expect(store.subflowsUsedBy(store.activeFlow!).map((f) => f.id)).toEqual([sub.id])
  })
})

describe('Replicator (pre-release review fixes)', () => {
  it('its lists follow the copies the expansion made, not an override of Copies', async () => {
    const { setOverride, clearAllOverrides } = await import('@/engine/overrides')
    engine.updateGraph([node('c', 'constant', { value: 5 }), rep('R', 'plus-one')], [edge('c', 'value', 'R', 'x')])
    setOverride('R', 'count', 10)
    await frames(1)
    expect(y()).toEqual([6, 6, 6])
    clearAllOverrides()
  })

  it("Copies and Split lists can't be mapped or recorded", async () => {
    const { default: spec } = await import('@latch/engine-ts/nodes/subflows/replicator')
    const { isBindableControl } = await import('@/services/input/bindings')
    for (const id of ['count', 'spread']) expect(isBindableControl(spec.definition.controls.find((c) => c.id === id)!, 'replicator')).toBe(false)
  })
})

describe('Replicator (pre-release review, part 2)', () => {
  it('a port typed array gets the whole list in every copy; an error inside a copy shows on the Replicator', async () => {
    flows.whole = { ...subflow('whole', [], [edge('in', 'value', 'out', 'value')]) }
    flows.whole.nodes[0] = node('in', 'subflow-input', { portId: 'x', portType: 'array' })
    engine.updateGraph([node('c', 'constant', { value: [1, 2] }), rep('R', 'whole', { count: 2 })], [edge('c', 'value', 'R', 'x')])
    await frames(1)
    expect(y()).toEqual([[1, 2], [1, 2]])
    // A node failing inside the copies (here a Subflow pointing at nothing) shows on the Replicator.
    flows.broken = subflow('broken', [node('S', 'subflow', { subflowId: 'gone' })], [edge('S', 'y', 'out', 'value')])
    engine.updateGraph([rep('B', 'broken', { count: 2 })], [])
    await frames(1)
    const { useRuntimeStore } = await import('@/stores/runtime')
    expect(String(useRuntimeStore().getNodeMetrics('B')?.lastError)).toMatch(/not found/)
  })
})

