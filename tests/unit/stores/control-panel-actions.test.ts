/**
 * What the Control Panel actions do, pinned before they move out of the ui store (refactor 3.3):
 * exposed controls, tile layout, and how each writes into the flows. Snapshots record the
 * state after each step; ids and dates are made deterministic.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const ids = vi.hoisted(() => ({ n: 0 }))
vi.mock('nanoid', () => ({ nanoid: () => `n${++ids.n}` }))

import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useControlPanelStore } from '@/stores/controlPanel'
import { allNodes } from '@/registry'

let flows: ReturnType<typeof useFlowsStore>
let cp: ReturnType<typeof useControlPanelStore>

beforeEach(() => {
  ids.n = 0
  localStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-03T12:00:00Z'))
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
  cp = useControlPanelStore()
})
afterEach(() => vi.useRealTimers())

/** The panel's working set, each flow's saved share, and what went to localStorage. */
function state() {
  return {
    exposed: JSON.parse(JSON.stringify(cp.exposedControls)),
    layout: JSON.parse(JSON.stringify(cp.controlPanelLayout)),
    flows: flows.flows.map((f) => ({ id: f.id, dirty: f.dirty, controlPanel: JSON.parse(JSON.stringify(f.controlPanel ?? null)) })),
    storage: Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])),
  }
}

describe('exposed controls', () => {
  it('expose, expose again, update, unexpose', () => {
    flows.createFlow('A')
    const a = flows.addNode('constant', { x: 0, y: 0 })!
    const b = flows.addNode('slider', { x: 0, y: 100 })!
    for (const f of flows.flows) f.dirty = false

    const first = cp.exposeControl(a.id, 'value', 'Value')
    expect(cp.exposeControl(a.id, 'value', 'Other label')).toEqual(first)
    expect(cp.exposedControls).toHaveLength(1)
    cp.exposeControl(b.id, 'value', 'Slider', { group: 'fx', size: 'large' })
    cp.exposeControl(b.id, 'min', 'Min', { group: 'fx' })
    expect(state()).toMatchSnapshot('after expose')

    cp.updateExposedControl(`${b.id}:min`, { label: 'Lowest', order: 7 })
    cp.updateExposedControl('missing', { label: 'x' })
    expect(cp.isControlExposed(b.id, 'min')).toBe(true)
    expect(cp.isControlExposed(b.id, 'max')).toBe(false)

    cp.unexposeControl(b.id, 'min')
    cp.unexposeControl(b.id, 'nothing')
    expect(state()).toMatchSnapshot('after unexpose')
  })
})

describe('tile layout', () => {
  it('ensure (creates once), update (manual on move), remove, prune, replace', () => {
    flows.createFlow('A')
    const a = flows.addNode('slider', { x: 0, y: 0 })!
    const b = flows.addNode('xy-pad', { x: 0, y: 100 })!
    expect(cp.ensureControlLayouts([{ key: a.id, nodeType: 'slider' }], 12)).toBe(true)
    expect(cp.ensureControlLayouts([{ key: a.id, nodeType: 'slider' }], 12)).toBe(false)
    expect(cp.controlPanelLayout).toHaveLength(1)
    cp.ensureControlLayouts([{ key: b.id, nodeType: 'unknown' }], 12)
    cp.updateControlLayout(a.id, { x: 6 })
    cp.updateControlLayout(b.id, { w: 5 }, true)
    cp.updateControlLayout('new-tile', { x: 1, y: 9 })
    cp.updateControlLayout('other-tile', { w: 2 })
    expect(state()).toMatchSnapshot('after get and update')

    cp.replaceControlLayouts([{ nodeId: b.id, x: 0, y: 4, w: 2, h: 2 }, { nodeId: 'third', x: 2, y: 4, w: 2, h: 2 }])
    cp.removeControlLayout('new-tile')
    cp.pruneControlLayouts(new Set([a.id, b.id, 'third']))
    expect(state()).toMatchSnapshot('after replace, remove, prune')
  })

  it('tile keys with a suffix belong to their node', () => {
    flows.createFlow('A')
    const a = flows.addNode('slider', { x: 0, y: 0 })!
    cp.updateControlLayout(`${a.id}:value`, { x: 0, y: 0, w: 3, h: 2 })
    cp.updateControlLayout('gone:value', { x: 4, y: 0, w: 3, h: 2 })
    cp.pruneControlLayouts(new Set([a.id]))
    expect(state()).toMatchSnapshot()
  })
})

describe('flows', () => {
  it('two flows holding the same node ids (libraries from before fresh ids on import)', () => {
    flows.createFlow('A')
    const a = flows.addNode('constant', { x: 0, y: 0 })!
    flows.createFlow('B')
    const fb = flows.activeFlow!
    // A flow in the library sharing A's node id, as imports before 1.10.2 left them.
    fb.nodes = [{ ...JSON.parse(JSON.stringify(flows.flows[0].nodes[0])) }]
    cp.exposeControl(a.id, 'value', 'Value')
    cp.updateControlLayout(a.id, { x: 2, y: 2, w: 3, h: 2 })
    expect(state()).toMatchSnapshot('exposed once, with both flows holding the node')
    expect(cp.isControlExposed(a.id, 'value')).toBe(true)
    cp.cleanupExposedControls([])
    expect(state()).toMatchSnapshot('cleanup with the node in another flow')
  })

  it('sync from flows, carrying entries in memory; replace one flow (another tab)', () => {
    const fa = flows.createFlow('A')
    const a = flows.addNode('constant', { x: 0, y: 0 })!
    const fb = flows.createFlow('B')
    const b = flows.addNode('constant', { x: 0, y: 0 })!
    fa.controlPanel = { exposed: [{ id: `${a.id}:value`, nodeId: a.id, controlId: 'value', label: 'A', group: 'default', order: 0, size: 'medium' }], layout: [{ nodeId: a.id, x: 0, y: 0, w: 3, h: 2 }] }
    cp.exposeControl(b.id, 'value', 'B in memory')
    cp.exposeControl('nowhere', 'value', 'In no flow')
    expect(cp.syncControlPanelFromFlows()).toEqual({ importedLegacy: true })
    cp.markControlPanelImported()
    expect(cp.syncControlPanelFromFlows()).toEqual({ importedLegacy: false })
    expect(state()).toMatchSnapshot('after sync')

    cp.replaceControlPanelForFlow({
      id: fb.id,
      nodes: fb.nodes,
      controlPanel: { exposed: [{ id: `${b.id}:value`, nodeId: b.id, controlId: 'value', label: 'B from the other tab', group: 'default', order: 3, size: 'small' }], layout: [{ nodeId: `${b.id}:value`, x: 5, y: 5, w: 2, h: 2 }] },
    })
    expect(state()).toMatchSnapshot('after replace')
    cp.replaceControlPanelForFlow({ id: fa.id, nodes: fa.nodes })
    expect(state()).toMatchSnapshot('after replace with none')
  })

  it('duplicate: clone onto new ids (exposed and tiles), nothing for an empty map', () => {
    flows.createFlow('A')
    const a = flows.addNode('slider', { x: 0, y: 0 })!
    cp.exposeControl(a.id, 'value', 'Value')
    cp.updateControlLayout(`${a.id}:value`, { x: 1, y: 1, w: 2, h: 2 })
    cp.cloneControlPanelForNodes(new Map())
    cp.cloneControlPanelForNodes(new Map([[a.id, 'copy-a'], ['absent', 'copy-x']]))
    expect(state()).toMatchSnapshot()
  })
})
