/**
 * Deleting from the canvas or the Properties panel, and drawing a wire, are undo steps (review of
 * the step-wise undo, 1.10.2). They used to be unrecorded; the old whole-graph undo happened to put
 * them back, but undo that takes back only recorded steps can't.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useGraphEdits } from '@/composables/useGraphEdits'

let flows: ReturnType<typeof useFlowsStore>
beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
  flows.createFlow('T')
})

const ids = () => flows.activeFlow!.nodes.map((n) => n.id)

describe('canvas and panel edits are undo steps', () => {
  it('a delete after a recorded move comes back with the first undo, wires and all', () => {
    const h = useFlowHistory()
    const edits = useGraphEdits()
    const a = flows.addNode('add', { x: 0, y: 0 })!
    const n = flows.addNode('add', { x: 200, y: 0 })!
    flows.addEdge(a.id, 'result', n.id, 'a')
    const wires = JSON.parse(JSON.stringify(flows.activeFlow!.edges))
    h.withHistory('Move node', () => flows.updateNodePosition(a.id, { x: 50, y: 0 }))
    edits.deleteSelection([n.id], [])
    expect(ids()).toEqual([a.id])
    expect(h.undo()).toBe(true)
    expect(ids()).toEqual([a.id, n.id])
    expect(flows.activeFlow!.edges).toEqual(wires)
    expect(flows.activeFlow!.nodes[0].position).toEqual({ x: 50, y: 0 }) // the move is still there
    h.redo()
    expect(ids()).toEqual([a.id])
  })

  it('a deleted wire on its own comes back', () => {
    const h = useFlowHistory()
    const edits = useGraphEdits()
    const a = flows.addNode('add', { x: 0, y: 0 })!
    const b = flows.addNode('add', { x: 200, y: 0 })!
    const e = flows.addEdge(a.id, 'result', b.id, 'a')!
    edits.deleteSelection([], [e.id])
    expect(flows.activeFlow!.edges).toEqual([])
    h.undo()
    expect(flows.activeFlow!.edges.map((x) => x.id)).toEqual([e.id])
  })

  it('a drawn wire goes with undo, and nothing selected records nothing', () => {
    const h = useFlowHistory()
    const edits = useGraphEdits()
    const a = flows.addNode('add', { x: 0, y: 0 })!
    const b = flows.addNode('add', { x: 200, y: 0 })!
    edits.deleteSelection([], [])
    expect(h.canUndo.value).toBe(false)
    edits.connect({ source: a.id, sourceHandle: 'result', target: b.id, targetHandle: 'a' })
    expect(flows.activeFlow!.edges).toHaveLength(1)
    expect(h.undo()).toBe(true)
    expect(flows.activeFlow!.edges).toEqual([])
  })
})
