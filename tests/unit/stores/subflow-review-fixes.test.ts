/**
 * The 1.9 cold review's subflow findings (docs/agents/AUDIT_2026-12-01_1.9.md): each test fails on
 * the code before its fix.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import { expandGraph, MAX_EXPANDED_NODES, type SubflowSource } from '@/engine/expandGraph'
import { resourceKey, resourceKeyAsync } from '@/services/flowOfNode'
import { isPresettable } from '@/utils/presets'
import { redactDocSecrets } from '@/services/agentTools/helpers'
import { REDACTED_SECRET } from '@/services/connections/redactSecrets'

let flows: ReturnType<typeof useFlowsStore>
beforeEach(() => {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
  flows.setActiveFlow(flows.createFlow('Main').id)
})
afterEach(() => vi.restoreAllMocks())

function engineOn(): ExecutionEngine {
  const e = new ExecutionEngine(engineApp())
  for (const [type, fn] of Object.entries(builtinExecutors)) e.registerExecutor(type, fn)
  e.registerLifecycles(collectedLifecycles())
  return e
}
const node = (id: string, nodeType: string, data: Record<string, unknown> = {}): Node =>
  ({ id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType, ...data } }) as unknown as Node

describe('1.9 review: subflow fixes', () => {
  it('(High) ports come from the port nodes: add, rename, retype and delete them inside the subflow', () => {
    const main = flows.activeFlowId!
    const sub = flows.createSubflow('Hand made')
    flows.setActiveFlow(sub.id)
    const inNode = flows.addNode('subflow-input', { x: 0, y: 0 }, { portName: 'Level', portType: 'number' })!
    flows.addNode('subflow-output', { x: 400, y: 0 }, { portName: 'Out' })
    flows.setActiveFlow(main)
    const inst = flows.addNode('subflow', { x: 0, y: 0 }, { subflowId: sub.id })!
    const c = flows.addNode('constant', { x: -300, y: 0 })!
    flows.syncSubflowInstances()
    const ins = () => flows.activeFlow!.nodes.find((n) => n.id === inst.id)!.data._dynamicInputs as Array<{ id: string; label: string; type: string }>
    expect(ins()).toEqual([{ id: expect.any(String), label: 'Level', type: 'number' }])
    expect(sub.subflowOutputs.map((p) => p.name)).toEqual(['Out'])
    flows.addEdge(c.id, 'value', inst.id, ins()[0].id)

    inNode.data = { ...inNode.data, portName: 'Gain', portType: 'any' }
    flows.syncSubflowInstances()
    expect(ins()[0]).toMatchObject({ label: 'Gain', type: 'any' })

    sub.nodes = sub.nodes.filter((n) => n.id !== inNode.id) // delete the input node inside
    expect(flows.syncSubflowInstances().pruned).toBe(1) // its wire goes, with the warning
    expect(ins()).toEqual([])
  })

  it('(High) a file that would expand into millions of nodes stops at the cap, quickly', () => {
    // 6 levels of 8 instances each: 8^6 = 262 144 leaf nodes if expanded fully.
    const subs: Record<string, SubflowSource> = {}
    for (let level = 0; level < 6; level++) {
      const inner = level === 0 ? [node('leaf', 'constant')] : Array.from({ length: 8 }, (_, i) => node(`i${i}`, 'subflow', { subflowId: `s${level - 1}` }))
      subs[`s${level}`] = { id: `s${level}`, nodes: inner, edges: [], subflowInputs: [], subflowOutputs: [] }
    }
    const t0 = performance.now()
    const x = expandGraph(Array.from({ length: 8 }, (_, i) => node(`top${i}`, 'subflow', { subflowId: 's5' })), [], (id) => subs[id])
    expect(performance.now() - t0).toBeLessThan(1000)
    expect(x.nodes.length).toBeLessThan(MAX_EXPANDED_NODES * 2)
    expect(x.nodes.some((n) => String(n.data?._expandError).includes('Too big'))).toBe(true)
  })

  it('(Medium) malformed port records from a file are dropped, not crashed on', () => {
    const file = JSON.stringify({
      format: 'latch-flow', formatVersion: 2,
      flow: { id: 'S1', name: 'Bad', kind: 'subflow', nodes: [], edges: [], ports: { inputs: [null, 5, { id: 'p', nodeId: 'n' }], outputs: 'nope' } },
      layout: { nodes: {} },
    })
    const id = flows.importFlows(file, { codePolicy: 'trust' }).flowIds![0]
    expect(() => flows.syncSubflowInstances()).not.toThrow()
    expect(flows.getFlowById(id)!.subflowInputs).toEqual([]) // no port node behind it: rebuilt empty
  })

  it('(Medium) a node inside an instance writes back to its node in the subflow, and finds its picked resources there', async () => {
    const main = flows.activeFlow!
    const sub = flows.createSubflow('Writer') // (becomes the active flow)
    flows.setActiveFlow(main.id)
    sub.nodes.push(node('w', 'write-back'))
    main.nodes.push(node('I', 'subflow', { subflowId: sub.id }))
    const engine = engineOn()
    engine.registerExecutor('write-back', () => new Map([['_controlUpdates', { calibrated: 42 }]]))
    engine.updateGraph(main.nodes, main.edges)
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    await engine.executeFrame()
    expect(sub.nodes.find((n) => n.id === 'w')!.data.calibrated).toBe(42)
    // A file or port picked on the node (keyed by its subflow and its own id) is the one the instance uses.
    const key = await resourceKeyAsync('I/w')
    expect(key).not.toBeNull()
    expect(key).toBe(resourceKey('w'))
    engine.stop()
  })

  it('(Low) a Subflow node can only run a subflow, never a main flow', async () => {
    const main = flows.activeFlow!
    const other = flows.createFlow('Other main')
    flows.setActiveFlow(main.id)
    other.nodes.push(node('c', 'constant'))
    main.nodes.push(node('I', 'subflow', { subflowId: other.id }))
    const engine = engineOn()
    engine.updateGraph(main.nodes, main.edges)
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    await engine.executeFrame()
    expect(String(engine.getNodeOutputs('I')?.get('_error'))).toMatch(/not found/)
    engine.stop()
  })

  it('(Low) Unpack reconnects every node a port fed inside, not just the first', () => {
    const c = flows.addNode('constant', { x: 0, y: 0 })!
    const a = flows.addNode('add', { x: 300, y: 0 })!
    const m = flows.addNode('multiply', { x: 300, y: 200 })!
    flows.addEdge(c.id, 'value', a.id, 'a')
    flows.addEdge(c.id, 'value', m.id, 'a')
    const made = flows.createSubflowFromSelection([a.id, m.id], 'Two')!
    // Two inside ports were made (one per inside port): point both inside wires at the first.
    const [p1, p2] = made.subflow.subflowInputs
    for (const e of made.subflow.edges) if (e.source === p2.nodeId) e.source = p1.nodeId
    flows.activeFlow!.edges = flows.activeFlow!.edges.filter((e) => e.targetHandle !== p2.id)
    flows.unpackSubflowInstance(made.instanceNodeId)
    const fromC = flows.activeFlow!.edges.filter((e) => e.source === c.id)
    expect(fromC).toHaveLength(2)
  })

  it('(Low) a breadcrumb path left behind by another way of switching flows is not shown', () => {
    const main = flows.activeFlowId!
    const sub = flows.createSubflow('S')
    flows.setActiveFlow(main)
    flows.enterSubflow(sub.id)
    expect(flows.editPath).toHaveLength(1)
    flows.activeFlowId = flows.createFlow('Elsewhere').id // a switch that bypasses setActiveFlow
    flows.activeFlowId = sub.id // and back to the subflow some other way
    flows.editTarget = 'other' // as if the path had led somewhere else
    expect(flows.editPath).toEqual([])
  })

  it('(Medium) secrets stay out of presets and scenes, and agent exports mask any already there', () => {
    expect(isPresettable({ id: 'token', type: 'text' }, 'clasp-connection')).toBe(false)
    expect(isPresettable({ id: 'key', type: 'text', props: { type: 'password' } }, 'x')).toBe(false)
    const doc = {
      flow: {
        nodes: [{ id: 'n1', type: 'clasp-connection', controls: {} }],
        presets: { 'clasp-connection': [{ name: 'p', values: { token: 'cpsk_in_preset' } }] },
        scenes: [{ id: 's', name: 's', values: { n1: { token: 'cpsk_in_scene' } } }],
      },
    }
    redactDocSecrets(doc)
    expect(JSON.stringify(doc)).not.toMatch(/cpsk_/)
    expect(JSON.stringify(doc).split(REDACTED_SECRET).length - 1).toBe(2)
  })
})
