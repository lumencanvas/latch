import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'

// A built-in spec that sets `deferred` (none does today): its executor must be registered as
// deferred, as a custom node's is. The flag was read by the docs ("Async: yes") but never
// reached the engine for built-in nodes.
vi.mock('@/registry/nodeRegistry', async (original) => ({
  ...(await original<typeof import('@/registry/nodeRegistry')>()),
  deferredNodeIds: new Set(['http-request']),
}))

import { getExecutionEngine } from '@/engine/ExecutionEngine'
import { useExecutionEngine } from '@/composables/useExecutionEngine'

beforeEach(() => setActivePinia(createPinia()))

describe('built-in executor registration', () => {
  it("passes a spec's deferred flag to the engine", () => {
    const register = vi.spyOn(getExecutionEngine(), 'registerExecutor')
    mount(defineComponent({ setup: () => { useExecutionEngine(); return () => null } }))
    const byType = new Map(register.mock.calls.map(([type, , opts]) => [type, opts?.deferred]))
    expect(byType.get('http-request')).toBe(true)
    expect(byType.get('add')).toBe(false)
  })
})
