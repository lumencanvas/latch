import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'

/** A file that fails validation is refused with a reason, not half-imported. */
const doc = (over: Record<string, unknown> = {}, nodes = [{ id: 'n1', type: 'constant', controls: {} }]) => JSON.stringify({
  format: 'latch-flow', formatVersion: 2,
  flow: { id: 'F', name: 'X', kind: 'main', nodes, edges: [] },
  layout: { nodes: {} },
  ...over,
})

describe('import validation', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('refuses two nodes with one id', () => {
    const flows = useFlowsStore()
    const r = flows.importFlows(doc({}, [{ id: 'n1', type: 'constant', controls: {} }, { id: 'n1', type: 'constant', controls: {} }]), { codePolicy: 'trust' })
    expect(r.success).toBe(false)
    expect(r.message).toMatch(/Duplicate node id: n1/)
    expect(flows.flows).toHaveLength(0)
    expect(flows.importFlow(doc({}, [{ id: 'n1', type: 'constant', controls: {} }, { id: 'n1', type: 'constant', controls: {} }]))).toBeNull()
  })

  it('refuses a file from a newer LATCH, saying why', () => {
    const r = useFlowsStore().importFlows(doc({ formatVersion: 99 }), { codePolicy: 'trust' })
    expect(r.success).toBe(false)
    expect(r.message).toMatch(/newer LATCH/)
  })

  it('still imports a good file', () => {
    expect(useFlowsStore().importFlows(doc(), { codePolicy: 'trust' }).success).toBe(true)
  })
})
