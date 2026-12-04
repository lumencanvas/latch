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
    flows.removeNode(a.id) // straight through the store, outside history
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

  /** A Subflow node running S1, its output wired to an Add's input; `sw` switches it, recorded. */
  function switchable() {
    const s1 = flows.createSubflow('S1')
    const out = flows.addSubflowOutput(s1.id, 'Out', 'number')!
    const s2 = flows.createSubflow('S2')
    const main = flows.createFlow('Main')
    const inst = flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: s1.id })!
    const add = flows.addNode('add', { x: 300, y: 0 })!
    flows.syncSubflowInstances()
    flows.addEdge(inst.id, out.id, add.id, 'a')
    // As the Properties panel does it: a control edit, recorded when its 500 ms burst ends, by which
    // time App.vue's sync has removed the wire, so the step holds the wire's removal too.
    const sw = (to: string) => {
      h.recordParamEdit(inst.id, 'Subflow', () => flows.updateNodeData(inst.id, { subflowId: to }))
      flows.syncSubflowInstances()
      vi.advanceTimersByTime(600)
    }
    return { s1, s2, main, inst, add, out, sw }
  }

  it("a wire back by undo, then deleted, isn't brought back by a later sync (review)", () => {
    const { s1, s2, main, sw } = switchable()
    sw(s2.id)
    expect(main.edges).toEqual([])
    h.undo()
    flows.syncSubflowInstances() // the ports signature changed: App.vue syncs
    expect(main.edges).toHaveLength(1)
    flows.removeEdges([main.edges[0].id])
    flows.addSubflowInput(s1.id, 'Another', 'number') // any later sync
    flows.syncSubflowInstances()
    expect(main.edges).toEqual([])
  })

  it('switching away and back twice leaves one wire, not two with one id (review)', () => {
    const { s1, s2, main, sw } = switchable()
    sw(s2.id)
    h.undo()
    flows.syncSubflowInstances()
    sw(s2.id)
    sw(s1.id)
    expect(main.edges).toHaveLength(1)
    expect(new Set(main.edges.map((e) => e.id)).size).toBe(1)
  })

  it('a wire stays out if its input was wired to something else meanwhile', () => {
    const { s1, s2, main, add, sw } = switchable()
    sw(s2.id)
    const c = flows.addNode('constant', { x: 0, y: 200 })!
    flows.addEdge(c.id, 'value', add.id, 'a')
    sw(s1.id)
    expect(main.edges.map((e) => e.source)).toEqual([c.id])
  })
})

describe('saved subflow wires, third review', () => {
  /** Main: instance I of S, its Out wired into an Add; returns what the cases need. */
  function wiredOut() {
    const sub = flows.createSubflow('S')
    const out = flows.addSubflowOutput(sub.id, 'Out', 'number')!
    const main = flows.createFlow('Main')
    const inst = flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: sub.id })!
    const add = flows.addNode('add', { x: 300, y: 0 })!
    flows.syncSubflowInstances()
    flows.addEdge(inst.id, out.id, add.id, 'a')
    const removePort = () => {
      flows.setActiveFlow(sub.id)
      h.withHistory('Delete port', () => flows.removeNodes([out.nodeId]))
      flows.syncSubflowInstances()
      flows.setActiveFlow(main.id)
    }
    return { sub, out, main, inst, add, removePort }
  }
  const wires = (f: { edges: { source: string; target: string }[] }) => f.edges.map((e) => `${e.source}>${e.target}`)

  it('a wire whose node was deleted, then the delete undone, still comes back with its port', () => {
    const { sub, main, inst, add, removePort } = wiredOut()
    removePort()
    h.withHistory('Delete instance', () => flows.removeNodes([inst.id]))
    flows.syncSubflowInstances()
    h.undo() // the instance is back
    flows.syncSubflowInstances()
    flows.setActiveFlow(sub.id)
    h.undo() // the port is back
    flows.syncSubflowInstances()
    expect(wires(main)).toEqual([`${inst.id}>${add.id}`])
  })

  it('a wire into an input that had another wire beside it comes back', () => {
    const { main, inst, add, removePort } = wiredOut()
    const c = flows.addNode('constant', { x: 0, y: 200 })!
    flows.addEdge(c.id, 'value', add.id, 'a')
    removePort()
    flows.setActiveFlow(flows.flows.find((f) => f.name === 'S')!.id)
    h.undo()
    flows.syncSubflowInstances()
    expect(wires(main).sort()).toEqual([`${c.id}>${add.id}`, `${inst.id}>${add.id}`].sort())
  })

  it('a wire into a many-wire input wired anew meanwhile still comes back', () => {
    const sub = flows.createSubflow('S')
    const out = flows.addSubflowOutput(sub.id, 'Obj', 'any')!
    const main = flows.createFlow('Main')
    const inst = flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: sub.id })!
    const scene = flows.addNode('scene-3d', { x: 300, y: 0 })!
    const many = useNodesStore().getDefinition('scene-3d')!.inputs.find((p) => p.multiple)!
    flows.syncSubflowInstances()
    flows.addEdge(inst.id, out.id, scene.id, many.id)
    flows.setActiveFlow(sub.id)
    h.withHistory('Delete port', () => flows.removeNodes([out.nodeId]))
    flows.syncSubflowInstances()
    flows.setActiveFlow(main.id)
    const box = flows.addNode('box-3d', { x: 0, y: 200 })!
    const boxOut = useNodesStore().getDefinition('box-3d')!.outputs[0].id
    flows.addEdge(box.id, boxOut, scene.id, many.id)
    flows.setActiveFlow(sub.id)
    h.undo()
    flows.syncSubflowInstances()
    expect(wires(main).sort()).toEqual([`${box.id}>${scene.id}`, `${inst.id}>${scene.id}`].sort())
  })

  it('switch away, undo, redo, then switch back by hand: the wire comes back', () => {
    const s1 = flows.createSubflow('S1')
    const out = flows.addSubflowOutput(s1.id, 'Out', 'number')!
    const s2 = flows.createSubflow('S2')
    const main = flows.createFlow('Main')
    const inst = flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: s1.id })!
    const add = flows.addNode('add', { x: 300, y: 0 })!
    flows.syncSubflowInstances()
    flows.addEdge(inst.id, out.id, add.id, 'a')
    const sw = (to: string) => {
      h.recordParamEdit(inst.id, 'Subflow', () => flows.updateNodeData(inst.id, { subflowId: to }))
      flows.syncSubflowInstances()
      vi.advanceTimersByTime(600)
    }
    sw(s2.id)
    h.undo(); flows.syncSubflowInstances()
    expect(main.edges).toHaveLength(1)
    h.redo(); flows.syncSubflowInstances()
    expect(main.edges).toHaveLength(0)
    sw(s1.id)
    expect(wires(main)).toEqual([`${inst.id}>${add.id}`])
  })

  it('a wire deleted on purpose after it came back stays deleted when its port goes and returns', () => {
    const { sub, main, removePort } = wiredOut()
    removePort()
    flows.setActiveFlow(sub.id)
    h.undo()
    flows.syncSubflowInstances()
    expect(main.edges).toHaveLength(1)
    flows.setActiveFlow(main.id)
    flows.removeEdges([main.edges[0].id])
    removePort()
    flows.setActiveFlow(sub.id)
    h.undo()
    flows.syncSubflowInstances()
    expect(main.edges).toEqual([])
  })
})
