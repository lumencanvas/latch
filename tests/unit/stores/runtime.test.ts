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

describe('node metrics', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('wake a reader for the field it reads, not for the rest', () => {
    const { nodeMetrics } = useRuntimeStore()
    nodeMetrics.record('a', { lastExecutionTime: 1, outputs: new Map([['v', 1]]) })
    let badge = 0
    let shown = 0
    const error = computed(() => { badge++; return nodeMetrics.get('a')?.lastError ?? null })
    const value = computed(() => { shown++; return nodeMetrics.get('a')?.outputValues?.v })
    void error.value
    expect(value.value).toBe(1)
    nodeMetrics.record('a', { lastExecutionTime: 2, outputs: new Map([['v', 2]]) })
    expect(value.value).toBe(2)
    expect(error.value).toBeNull()
    expect([badge, shown]).toEqual([1, 2])
  })

  it('read a source only for what is shown, once a frame, and keep its last values when it goes', () => {
    const { nodeMetrics } = useRuntimeStore()
    let now = 1
    const asked: string[] = []
    nodeMetrics.pullFrom((id) => { asked.push(id); return new Map([['v', now]]) }, ['a', 'b'])
    const value = computed(() => nodeMetrics.get('a')?.outputValues?.v)
    expect([value.value, value.value, nodeMetrics.peek('a')?.v]).toEqual([1, 1, 1])
    now = 2
    nodeMetrics.sourceRan()
    nodeMetrics.sourceRan()
    expect(value.value).toBe(2)
    expect(asked).toEqual(['a', 'a'])

    now = 3
    nodeMetrics.sourceRan()
    nodeMetrics.dropSource(true)
    now = 4
    expect([value.value, nodeMetrics.peek('b')?.v]).toEqual([3, 3])
  })

  it('forget a removed node, and tell who shows it', () => {
    const { nodeMetrics } = useRuntimeStore()
    nodeMetrics.record('a', { outputs: new Map([['v', 1]]) })
    const value = computed(() => nodeMetrics.get('a')?.outputValues?.v)
    expect(value.value).toBe(1)
    nodeMetrics.gc(new Set())
    expect(value.value).toBeUndefined()
  })
})
