import { describe, it, expect, beforeEach } from 'vitest'
import { computed } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { useRuntimeStore } from '@/stores/runtime'

/**
 * Per-node error metrics that drive the BaseNode error badge. The badge keys off
 * metrics.lastError, so the store must: record errors even on a node's first-ever
 * (failed) execution, clear lastError when the node next succeeds, and keep the
 * cumulative errorCount + errors[] history intact.
 */
describe('runtime store node error metrics', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('addError records on a node that never executed (first-frame failure)', () => {
    const store = useRuntimeStore()
    store.addError({ nodeId: 'n1', message: 'boom', timestamp: 1 })

    expect(store.getNodeMetrics('n1')?.lastError).toBe('boom')
    expect(store.getNodeMetrics('n1')?.errorCount).toBe(1)
  })

  it('a successful execution clears lastError but keeps errorCount and history', () => {
    const store = useRuntimeStore()
    store.addError({ nodeId: 'n1', message: 'boom', timestamp: 1 })

    store.updateNodeMetrics('n1', { lastExecutionTime: 2 })

    expect(store.getNodeMetrics('n1')?.lastError).toBeNull()
    expect(store.getNodeMetrics('n1')?.errorCount).toBe(1) // cumulative preserved
    expect(store.errors.length).toBe(1) // error log untouched
  })

  it('re-erroring after a recovery sets lastError again', () => {
    const store = useRuntimeStore()
    store.updateNodeMetrics('n1', { lastExecutionTime: 1 }) // healthy first run
    expect(store.getNodeMetrics('n1')?.lastError).toBeNull()

    store.addError({ nodeId: 'n1', message: 'again', timestamp: 2 })
    expect(store.getNodeMetrics('n1')?.lastError).toBe('again')
    expect(store.getNodeMetrics('n1')?.errorCount).toBe(1)
  })

  it('recordNodeError also records on an unseen node', () => {
    const store = useRuntimeStore()
    store.recordNodeError('n2', 'Node 2', 'oops')

    expect(store.getNodeMetrics('n2')?.lastError).toBe('oops')
    expect(store.getNodeMetrics('n2')?.errorCount).toBe(1)
  })
})

describe('runtime store reads', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('wake for their own node only, and for its errors and a clear', () => {
    const store = useRuntimeStore()
    store.updateNodeMetrics('a', { lastExecutionTime: 1 })
    let runs = 0
    const error = computed(() => { runs++; return store.getNodeMetrics('a')?.lastError ?? null })
    expect(error.value).toBeNull()

    store.updateNodeMetrics('b', { lastExecutionTime: 1 })
    store.updateNodeMetrics('b', { lastExecutionTime: 2 })
    expect(error.value).toBeNull()
    expect(runs).toBe(1)

    store.setNodeError('a', 'boom')
    expect(error.value).toBe('boom')
    store.updateNodeMetrics('a', { lastExecutionTime: 2 })
    expect(error.value).toBeNull()
  })

  it('wake when a node reports for the first time', () => {
    const store = useRuntimeStore()
    const time = computed(() => store.getNodeMetrics('late')?.executionTime ?? null)
    expect(time.value).toBeNull()
    store.updateNodeMetrics('late', { lastExecutionTime: 3 })
    expect(time.value).toBe(3)
  })
})
