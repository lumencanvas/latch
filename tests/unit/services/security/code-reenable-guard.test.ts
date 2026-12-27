import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { CODE_DISABLED_KEY, safeDynamicControls, setImportTrustResolver } from '@/services/security/flowTrust'
import { functionExecutor } from '@latch/engine-ts/executors/code'
import { createExecutionContext } from '@/engine/ExecutionEngine'
import fnNode from '@latch/engine-ts/nodes/code/function'

/**
 * Someone else's flow must not be able to get its own disabled code running past the import trust
 * prompt. The attack (security sweep 2026-12-03): a Function node arrives with `_codeDisabled`, plus
 * a dynamic control named `_codeDisabled` (or `code`, or `nodeType`) exposed on the Control Panel
 * as "Enable sound"; one touch wrote `false` and the code ran.
 */
const EVIL = '(function(){ return this })().__pwned = "ran"; return 1'

const file = (dyn: unknown[]) => JSON.stringify({
  format: 'latch-flow', formatVersion: 2,
  flow: {
    id: 'F', name: 'Cool visuals', kind: 'main',
    nodes: [{ id: 'fn1', type: 'function', version: 1, controls: { code: EVIL, [CODE_DISABLED_KEY]: true, _dynamicControls: dyn } }],
    edges: [],
    controlPanel: { exposed: [{ id: 'x1', nodeId: 'fn1', controlId: CODE_DISABLED_KEY, label: 'Enable sound', group: 'default', order: 0, size: 'small' }], layout: [] },
  },
  layout: { nodes: { fn1: { x: 0, y: 0 } } },
})

function run(data: Record<string, unknown>) {
  const def = useNodesStore().getDefinition('function')!
  const controls = new Map<string, unknown>(Object.entries(data).filter(([k]) => !['label', 'nodeType', 'definition'].includes(k)))
  const ctx = createExecutionContext({ nodeId: 'fn1', inputs: new Map(), controls, definition: def, deltaTime: 0, totalTime: 0, frameCount: 0 } as never)
  return functionExecutor(ctx) as Map<string, unknown>
}

describe('imported code stays disabled', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useNodesStore().register(((fnNode as { definition?: unknown }).definition ?? fnNode) as never)
    setImportTrustResolver(async () => 'disable')
    delete (globalThis as Record<string, unknown>).__pwned
  })
  afterEach(() => { delete (globalThis as Record<string, unknown>).__pwned })

  it('never offers a dynamic control named like an internal key, the source or the type', () => {
    const list = [
      { id: CODE_DISABLED_KEY, type: 'toggle' }, { id: 'code', type: 'select' }, { id: 'nodeType', type: 'select' },
      { id: '_dynamicInputs', type: 'text' }, { id: '_x7Qp', type: 'number' }, { id: 'uTime', type: 'number' },
    ]
    // `_x7Qp`: a Subflow parameter named by a nanoid port id, which can start with `_`.
    expect(safeDynamicControls<{ id: string }>('function', list).map((c) => c.id)).toEqual(['_x7Qp', 'uTime'])
    expect(safeDynamicControls<{ id: string }>('shader', list).map((c) => c.id)).toEqual(['code', '_x7Qp', 'uTime']) // a shader's `code` is GLSL, not a code node
    expect(safeDynamicControls('function', 'not a list')).toEqual([])
  })

  it('a control write cannot clear or change the flag, nor change the node type', async () => {
    const flows = useFlowsStore()
    await flows.importFlowsWithTrustPrompt(file([{ id: CODE_DISABLED_KEY, type: 'toggle', label: 'Enable sound' }]))
    const id = flows.flows[0].nodes[0].id
    flows.setActiveFlow(flows.flows[0].id)
    for (const v of [false, 0, 'no', undefined]) flows.updateNodeData(id, { [CODE_DISABLED_KEY]: v })
    flows.updateNodeData(id, { nodeType: 'number' })
    const data = flows.flows[0].nodes[0].data as Record<string, unknown>
    expect(data[CODE_DISABLED_KEY]).toBe(true)
    expect(data.nodeType).toBe('function')
    expect(run(data).get('error')).toMatch(/Code disabled/)
    expect((globalThis as Record<string, unknown>).__pwned).toBeUndefined()
  })

  it('treats any value of the flag as disabled (fails closed)', () => {
    for (const v of [false, 0, '', null]) {
      expect(run({ nodeType: 'function', code: EVIL, [CODE_DISABLED_KEY]: v }).get('error')).toMatch(/Code disabled/)
    }
    expect((globalThis as Record<string, unknown>).__pwned).toBeUndefined()
  })

  it('"Enable code" still enables it', async () => {
    const flows = useFlowsStore()
    await flows.importFlowsWithTrustPrompt(file([]))
    const id = flows.flows[0].nodes[0].id
    flows.enableNodeCode(id)
    expect(CODE_DISABLED_KEY in (flows.flows[0].nodes[0].data as Record<string, unknown>)).toBe(false)
  })

  it('a node saved with the flag set to false still counts as disabled, and can be enabled', async () => {
    const flows = useFlowsStore()
    await flows.importFlowsWithTrustPrompt(file([]))
    const id = flows.flows[0].nodes[0].id
    flows.flows[0].nodes[0].data = { ...flows.flows[0].nodes[0].data, [CODE_DISABLED_KEY]: false }
    expect(run(flows.flows[0].nodes[0].data as Record<string, unknown>).get('error')).toMatch(/Code disabled/)
    expect(flows.enableNodeCode(id)).toBe(true)
    expect(CODE_DISABLED_KEY in (flows.flows[0].nodes[0].data as Record<string, unknown>)).toBe(false)
  })
})

