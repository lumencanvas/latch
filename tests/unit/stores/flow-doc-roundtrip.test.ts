/**
 * A flow in a file and in the editor (REFACTOR_PLAN 3.1, characterization before moving the
 * conversion out of the flows store): what an import makes of a file, and that exporting it again
 * gives back the same file. Fixed ids throughout, so the snapshots are exact.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'

const sub = {
  format: 'latch-flow', formatVersion: 2,
  flow: {
    id: 'SUB', name: 'Gain stage', kind: 'subflow',
    nodes: [
      { id: 'si', type: 'subflow-input', version: 1, controls: { portId: 'p1', portType: 'number', defaultValue: '2' } },
      { id: 'sm', type: 'multiply', version: 1, controls: { b: 3 } },
      { id: 'so', type: 'subflow-output', version: 1, controls: { portId: 'p2' } },
    ],
    edges: [
      { id: 'se1', from: 'si:value', to: 'sm:a' },
      { id: 'se2', from: 'sm:result', to: 'so:value' },
    ],
    ports: { inputs: [{ id: 'p1', name: 'Gain', type: 'number', nodeId: 'si' }], outputs: [{ id: 'p2', name: 'Out', type: 'number', nodeId: 'so' }] },
  },
  layout: { nodes: { si: { x: 50, y: 50 }, sm: { x: 200, y: 50 }, so: { x: 400, y: 50 } } },
}

const main = {
  format: 'latch-flow', formatVersion: 2,
  flow: {
    id: 'MAIN', name: 'Show', kind: 'main', description: 'A test show', icon: 'music', category: 'tests', runInBackground: true,
    nodes: [
      { id: 'sl', type: 'slider', version: 1, controls: { value: 0.25, min: 0, max: 1, nodeType: 'function', label: 'sneaky' } },
      { id: 'ws', type: 'bellows-workstation', version: 99, controls: { future: true } },
      { id: 'gh', type: 'made-up-node', version: 3, controls: { keep: 'me', _dynamicInputs: [{ id: 'stale', type: 'any', label: 'stale' }] } },
      { id: 'in', type: 'subflow', version: 1, controls: { subflowId: 'SUB', p1: 5 } },
      { id: 'mon', type: 'monitor', controls: {} },
    ],
    edges: [
      { id: 'e1', from: 'sl:value', to: 'gh:in' },
      { id: 'e2', from: 'gh:out', to: 'in:p1' },
      { id: 'e3', from: 'in:p2', to: 'mon:value' },
      { id: 'e4', from: 'nowhere:value', to: 'mon:value' },
    ],
    controlPanel: { exposed: [{ id: 'sl:value', nodeId: 'sl', controlId: 'value', label: 'Level' }], layout: [{ nodeId: 'sl:value', x: 0, y: 0, w: 2, h: 1 }] },
    presets: { slider: [{ name: 'Half', values: { value: 0.5 } }] },
    scenes: [{ id: 'sc', name: 'Loud', values: { sl: { value: 0.9 } } }],
    bindings: [{ id: 'b1', nodeId: 'sl', controlId: 'value', source: { kind: 'midi', device: '', channel: 0, type: 'cc', number: 7 } }],
    motions: [{ id: 'm1', nodeId: 'sl', controlId: 'value', points: [[0, 0], [1, 1]], length: 2 }],
  },
  layout: { nodes: { sl: { x: 10, y: 20, label: 'Master' }, ws: { x: 300, y: 0, w: 420, h: 300 }, gh: { x: 100, y: 100 }, in: { x: 200, y: 200 }, mon: { x: 400, y: 200 } } },
}

const file = (presets: unknown = main.flow.presets) => JSON.stringify({
  format: 'latch-flow', formatVersion: 2, activeFlowId: 'MAIN',
  exportedFlows: [{ ...main, flow: { ...main.flow, presets } }, sub],
})

/** What the editor holds, without dates. */
const held = (flows: ReturnType<typeof useFlowsStore>) =>
  JSON.parse(JSON.stringify(flows.flows.map(({ createdAt: _c, updatedAt: _u, ...f }) => f)))

const byId = (list: Array<{ nodes: Array<{ id: string }> }>) =>
  list.map((f) => ({ ...f, nodes: [...f.nodes].sort((a, b) => a.id.localeCompare(b.id)) }))

/** A new editor, every node type known. */
function freshStore() {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  return useFlowsStore()
}

let flows: ReturnType<typeof useFlowsStore>
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  flows = freshStore()
})

describe('a flow in a file and in the editor', () => {
  it('imports a file as it always has', () => {
    const report = flows.importFlows(file(), { replace: true, codePolicy: 'trust' })
    expect(report).toMatchSnapshot('report')
    expect(held(flows)).toMatchSnapshot('flows')
  })

  it('exports what it imported (the flow with its subflow), and imports that the same again', () => {
    flows.importFlows(file(), { replace: true, codePolicy: 'trust' })
    const exported = flows.exportFlow('MAIN', { secrets: 'keep' })
    expect(JSON.parse(exported)).toMatchSnapshot('exported')
    const before = held(flows)
    const again = freshStore()
    again.importFlows(exported, { replace: true, codePolicy: 'trust' })
    // A file lists nodes by id (stable diffs), so the editor's order may differ; nothing else does.
    expect(byId(held(again))).toEqual(byId(before))
    expect(again.exportFlow('MAIN', { secrets: 'keep' })).toBe(exported)
  })

  it('leaves out presets and scenes that are not shaped right', () => {
    flows.importFlows(file([{ name: 'not a map' }]), { replace: true, codePolicy: 'trust' })
    expect(flows.getFlowById('MAIN')!.presets).toBeUndefined()
    const bad = JSON.parse(file())
    bad.exportedFlows[0].flow.scenes = [{}]
    flows.importFlows(JSON.stringify(bad), { replace: true, codePolicy: 'trust' })
    expect(flows.getFlowById('MAIN')!.scenes).toBeUndefined()
  })

  it('refuses a file it cannot import, saying why', () => {
    const report = flows.importFlows(JSON.stringify({ ...main, formatVersion: 99 }), { codePolicy: 'trust' })
    expect(report).toMatchObject({ success: false, message: expect.stringMatching(/newer LATCH/) })
  })
})
