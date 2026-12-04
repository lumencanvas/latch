import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const db = new Map<string, { id: string; name: string } & Record<string, unknown>>()
vi.mock('@/services/database', () => ({
  flowStorage: {
    getAll: async () => [...db.values()].map((f) => JSON.parse(JSON.stringify(f))),
    getById: async (id: string) => (db.has(id) ? JSON.parse(JSON.stringify(db.get(id))) : undefined),
    save: async (flow: { id: string; name: string }) => { db.set(flow.id, JSON.parse(JSON.stringify(flow))) },
    delete: async (id: string) => { db.delete(id) },
  },
  settingsStorage: { get: async () => undefined, save: async () => {}, getDefaults: () => ({}) },
  initializeDatabase: async () => {},
}))

import { useFlowsStore } from '@/stores/flows'
import { usePersistence } from '@/composables/usePersistence'
import { __resetCrossTabForTest } from '@/services/crossTab'

import { AUTOSAVE_MS } from '@/composables/usePersistence'

/**
 * Autosave saves any flow with unsaved changes, not only the open one: the engine writes into
 * subflows, a deleted port prunes wires in the flows that use it, the Control Panel splits across
 * flows. Those used to wait for an edit to the open flow, and were lost on close.
 */
const stored = (id: string, name: string) => ({ id, name, description: '', nodes: [], edges: [], createdAt: new Date(), updatedAt: new Date(), open: true })

describe('autosave', () => {
  beforeEach(async () => {
    db.clear()
    __resetCrossTabForTest()
    setActivePinia(createPinia())
    db.set('A', stored('A', 'Open'))
    db.set('B', stored('B', 'Background'))
    await usePersistence().initialize()
  })
  afterEach(() => { vi.useRealTimers(); __resetCrossTabForTest() })

  it('saves a flow changed in the background, and the flows store says something is unsaved', async () => {
    const flows = useFlowsStore()
    flows.setActiveFlow('A')
    vi.useFakeTimers()
    const b = flows.flows.find((f) => f.id === 'B')!
    b.name = 'Changed in the background'
    b.dirty = true
    expect(flows.hasUnsavedChanges).toBe(true)
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 500)
    expect(db.get('B')?.name).toBe('Changed in the background')
    expect(flows.hasUnsavedChanges).toBe(false)
  })
})
