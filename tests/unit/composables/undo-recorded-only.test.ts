/**
 * Undo takes back what it recorded and nothing else (W3 item 2; sweep #17). Undo used to put the
 * whole graph back as it was before the edit, so it also reverted what changed since without being
 * recorded: a scene recall, an engine write-back, a MIDI-moved control. And wires to a subflow port
 * that were removed with the port (in the flows using the subflow) didn't come back with it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { useFlowHistory } from '@/composables/useFlowHistory'

let flows: ReturnType<typeof useFlowsStore>
let h: ReturnType<typeof useFlowHistory>
beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
  h = useFlowHistory()
  vi.useFakeTimers()
})
afterEach(() => {
  h.cancelParamEdit()
  vi.useRealTimers()
})

const node = (id: string) => flows.activeFlow!.nodes.find((n) => n.id === id)

describe('undo and redo take back only what was recorded', () => {
  it('a move, with another node changed since by something unrecorded', () => {
    flows.createFlow('T')
    const a = flows.addNode('constant', { x: 0, y: 0 }, { value: 1 })!
    const b = flows.addNode('constant', { x: 0, y: 200 }, { value: 5 })!
    h.withHistory('Move', () => flows.updateNodePosition(a.id, { x: 100, y: 0 }))
    flows.updateNodeData(b.id, { value: 9 }) // a scene recall, an engine write-back
    expect(h.undo()).toBe(true)
    expect(node(a.id)!.position).toEqual({ x: 0, y: 0 })
    expect(node(b.id)!.data.value).toBe(9)
    expect(flows.activeFlow!.dirty).toBe(true)
    expect(h.redo()).toBe(true)
    expect(node(a.id)!.position).toEqual({ x: 100, y: 0 })
    expect(node(b.id)!.data.value).toBe(9)
  })

  it('a delete comes back in its place with its wires, and later changes stay', () => {
    flows.createFlow('T')
    const ids = [0, 1, 2].map((i) => flows.addNode('add', { x: i * 200, y: 0 }, { b: i })!.id)
    flows.addEdge(ids[0], 'result', ids[1], 'a')
    flows.addEdge(ids[1], 'result', ids[2], 'a')
    const order = flows.activeFlow!.nodes.map((n) => n.id)
    const wires = JSON.parse(JSON.stringify(flows.activeFlow!.edges))
    h.withHistory('Delete', () => flows.removeNodes([ids[1]]))
    flows.updateNodeData(ids[2], { b: 7 })
    h.undo()
    expect(flows.activeFlow!.nodes.map((n) => n.id)).toEqual(order)
    expect(flows.activeFlow!.edges).toEqual(wires)
    expect(node(ids[2])!.data.b).toBe(7)
    h.redo()
    expect(flows.activeFlow!.nodes.map((n) => n.id)).toEqual([ids[0], ids[2]])
    expect(flows.activeFlow!.edges).toEqual([])
    expect(node(ids[2])!.data.b).toBe(7)
  })

  it('a control edit, with another control of the same node changed since', () => {
    flows.createFlow('T')
    const a = flows.addNode('add', { x: 0, y: 0 }, { a: 1, b: 2 })!
    h.recordParamEdit(a.id, 'Change a', () => flows.updateNodeData(a.id, { a: 10 }))
    vi.advanceTimersByTime(600)
    flows.updateNodeData(a.id, { b: 20 }) // moved by MIDI
    h.undo()
    expect(node(a.id)!.data).toMatchObject({ a: 1, b: 20 })
  })

  it("doesn't bring back a node deleted since, nor wires to it", () => {
    flows.createFlow('T')
    const a = flows.addNode('add', { x: 0, y: 0 })!
    const b = flows.addNode('add', { x: 200, y: 0 })!
    h.withHistory('Wire', () => flows.addEdge(a.id, 'result', b.id, 'a'))
    h.withHistory('Move', () => flows.updateNodePosition(a.id, { x: 50, y: 50 }))
    flows.removeNode(a.id) // by an agent tool, outside history
    h.undo()
    h.undo()
    expect(node(a.id)).toBeUndefined()
    h.redo()
    expect(flows.activeFlow!.edges).toEqual([])
    expect(flows.activeFlow!.nodes.map((n) => n.id)).toEqual([b.id])
  })

  it('a step whose edit is already undone by hand changes nothing more', () => {
    flows.createFlow('T')
    const a = flows.addNode('constant', { x: 0, y: 0 }, { value: 1 })!
    h.withHistory('Set', () => flows.updateNodeData(a.id, { value: 2 }))
    flows.updateNodeData(a.id, { value: 1 })
    h.undo()
    expect(node(a.id)!.data.value).toBe(1)
  })
})

describe('wires to a subflow port come back with the port', () => {
  it('undoing the port\'s removal inside the subflow restores the wires the flows using it lost', () => {
    const sub = flows.createSubflow('S')
    const port = flows.addSubflowInput(sub.id, 'Gain', 'number')!
    const main = flows.createFlow('Main')
    const c = flows.addNode('constant', { x: 0, y: 0 }, { value: 3 })!
    const inst = flows.addNode('subflow', { x: 300, y: 0 }, { subflowId: sub.id })!
    flows.syncSubflowInstances()
    flows.addEdge(c.id, 'value', inst.id, port.id)
    const wired = JSON.parse(JSON.stringify(main.edges))

    flows.setActiveFlow(sub.id)
    h.withHistory('Delete', () => flows.removeNodes([port.nodeId]))
    expect(flows.syncSubflowInstances().pruned).toBe(1) // as App.vue's watcher does
    expect(main.edges).toEqual([])

    h.undo()
    flows.syncSubflowInstances()
    expect(main.edges).toEqual(wired)
    expect(main.dirty).toBe(true)

    // Removed again (redo): gone again; and a wire whose other end went meanwhile stays gone.
    h.redo()
    flows.syncSubflowInstances()
    expect(main.edges).toEqual([])
    main.nodes = main.nodes.filter((n) => n.id !== c.id)
    h.undo()
    flows.syncSubflowInstances()
    expect(main.edges).toEqual([])
  })

  it('a wire between two instances waits for both its ports', () => {
    const s1 = flows.createSubflow('S1')
    const out1 = flows.addSubflowOutput(s1.id, 'Out', 'number')!
    const s2 = flows.createSubflow('S2')
    const in2 = flows.addSubflowInput(s2.id, 'In', 'number')!
    const main = flows.createFlow('Main')
    const i1 = flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: s1.id })!
    const i2 = flows.addNode('subflow', { x: 300, y: 0 }, { subflowId: s2.id })!
    flows.syncSubflowInstances()
    flows.addEdge(i1.id, out1.id, i2.id, in2.id)

    flows.setActiveFlow(s1.id)
    h.withHistory('Delete', () => flows.removeNodes([out1.nodeId]))
    flows.syncSubflowInstances()
    expect(main.edges).toEqual([])
    // S2 changes meanwhile: its In port is there, S1's Out isn't, so the wire stays out.
    flows.addSubflowInput(s2.id, 'More', 'number')
    flows.syncSubflowInstances()
    expect(main.edges).toEqual([])
    flows.setActiveFlow(s1.id)
    h.undo()
    flows.syncSubflowInstances()
    expect(main.edges.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle])).toEqual([[i1.id, out1.id, i2.id, in2.id]])
  })
})
