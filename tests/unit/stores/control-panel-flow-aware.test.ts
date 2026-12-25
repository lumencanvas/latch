/**
 * Control Panel entries belong to a flow, not just to a node id (refactor 3.3). Libraries from
 * before 1.10.2 can hold two flows with the same node ids (a flow imported while it was open kept
 * its ids). The panel keyed entries by node id only, so the two flows shared exposures and tiles,
 * and each save moved the entries into whichever flow came last.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore, type FlowState } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useControlPanelStore } from '@/stores/controlPanel'
import { usePresetsStore } from '@/stores/presets'
import { allNodes } from '@/registry'

let flows: ReturnType<typeof useFlowsStore>
let cp: ReturnType<typeof useControlPanelStore>
let A: FlowState
let B: FlowState
let n: string

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('latch-control-panel-in-flows', '1')
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
  cp = useControlPanelStore()
  A = flows.createFlow('A')
  n = flows.addNode('slider', { x: 0, y: 0 }, { value: 0.25 })!.id
  B = flows.createFlow('B')
  B.nodes = JSON.parse(JSON.stringify(A.nodes)) // same node id, as an old re-import left it
  flows.setActiveFlow(A.id)
})

const saved = (f: FlowState) => ({
  exposed: (f.controlPanel?.exposed ?? []).map((c) => c.label),
  tiles: (f.controlPanel?.layout ?? []).map((l) => [l.nodeId, l.x, l.y]),
})
const tile = (flowId: string, key: string) => cp.controlPanelLayout.find((l) => l.flowId === flowId && l.nodeId === key)

describe('two flows holding the same node id', () => {
  it('exposing in one flow leaves the other alone, and each saves its own', () => {
    cp.exposeControl(n, 'value', 'In A')
    expect(saved(A).exposed).toEqual(['In A'])
    expect(saved(B).exposed).toEqual([])
    flows.setActiveFlow(B.id)
    expect(cp.isControlExposed(n, 'value')).toBe(false)
    cp.exposeControl(n, 'value', 'In B')
    expect(saved(A).exposed).toEqual(['In A'])
    expect(saved(B).exposed).toEqual(['In B'])
    cp.unexposeControl(n, 'value')
    expect(saved(A).exposed).toEqual(['In A'])
    expect(saved(B).exposed).toEqual([])
    flows.setActiveFlow(A.id)
    expect(cp.isControlExposed(n, 'value')).toBe(true)
  })

  it('each flow has its own tile for the node: placing one leaves the other', () => {
    cp.ensureControlLayouts([{ key: n, nodeType: 'slider' }], 12)
    flows.setActiveFlow(B.id)
    cp.ensureControlLayouts([{ key: n, nodeType: 'slider' }], 12)
    expect(tile(A.id, n)).toBeDefined()
    expect(tile(B.id, n)).toBeDefined()
    cp.placeControlTile(n, { x: 6, y: 4, w: 2, h: 2 }, 12, new Set([n]))
    expect(saved(B).tiles).toEqual([[n, 6, 4]])
    expect(saved(A).tiles).toEqual([[n, 0, 0]])
    flows.setActiveFlow(A.id)
    cp.autoLayoutAll([{ id: n, nodeType: 'slider' }], 12)
    expect(saved(B).tiles).toEqual([[n, 6, 4]])
  })

  it('loading both from storage keeps each flow\'s entries in that flow', () => {
    const entry = (label: string) => ({ id: `${n}:value`, nodeId: n, controlId: 'value', label, group: 'default', order: 0, size: 'medium' as const })
    A.controlPanel = { exposed: [entry('Saved in A')], layout: [{ nodeId: n, x: 0, y: 0, w: 2, h: 2 }] }
    B.controlPanel = { exposed: [entry('Saved in B')], layout: [{ nodeId: n, x: 8, y: 8, w: 2, h: 2 }] }
    cp.syncControlPanelFromFlows()
    expect(saved(A)).toEqual({ exposed: ['Saved in A'], tiles: [[n, 0, 0]] })
    expect(saved(B)).toEqual({ exposed: ['Saved in B'], tiles: [[n, 8, 8]] })
    // Another tab saves B: A's entries stay.
    cp.replaceControlPanelForFlow({ ...B, controlPanel: { exposed: [entry('B, other tab')], layout: [] } })
    cp.persistControlPanel()
    expect(saved(A)).toEqual({ exposed: ['Saved in A'], tiles: [[n, 0, 0]] })
    expect(saved(B)).toEqual({ exposed: ['B, other tab'], tiles: [] })
  })

  it('removing the node from one flow drops only that flow\'s entries', () => {
    cp.exposeControl(n, 'value', 'In A')
    cp.ensureControlLayouts([{ key: n, nodeType: 'slider' }], 12)
    flows.setActiveFlow(B.id)
    cp.exposeControl(n, 'value', 'In B')
    cp.ensureControlLayouts([{ key: n, nodeType: 'slider' }], 12)
    flows.setActiveFlow(A.id)
    flows.removeNode(n)
    cp.cleanupExposedControls(flows.activeNodes.map((x) => x.id))
    expect(saved(A)).toEqual({ exposed: [], tiles: [] })
    expect(saved(B)).toEqual({ exposed: ['In B'], tiles: [[n, 0, 0]] })
  })

  it('duplicating one flow copies only its own entries', () => {
    cp.exposeControl(n, 'value', 'In A')
    flows.setActiveFlow(B.id)
    cp.exposeControl(n, 'value', 'In B')
    const copy = flows.duplicateFlow(A.id, (idMap) => cp.cloneControlPanelForNodes(idMap, A.id))!
    expect(saved(copy).exposed).toEqual(['In A'])
  })

  it('a scene saved in one flow holds only that flow\'s exposed controls', () => {
    flows.setActiveFlow(B.id)
    cp.exposeControl(n, 'value', 'In B')
    flows.setActiveFlow(A.id)
    // A's Slider is a tile, so a scene holds its value; B's exposed entry for the same id isn't A's.
    expect(usePresetsStore().sceneControls()).toEqual([{ nodeId: n, controlId: 'value' }])
    expect(usePresetsStore().saveScene('A scene')!.values).toEqual({ [n]: { value: 0.25 } })
  })

  it('saved entries carry no flow id (the flow they are saved in says it)', () => {
    cp.exposeControl(n, 'value', 'In A')
    cp.ensureControlLayouts([{ key: n, nodeType: 'slider' }], 12)
    expect(Object.keys(A.controlPanel!.exposed[0])).not.toContain('flowId')
    expect(Object.keys(A.controlPanel!.layout[0])).not.toContain('flowId')
  })
})
