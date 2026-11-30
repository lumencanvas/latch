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
import { useUIStore } from '@/stores/ui'
import { usePersistence } from '@/composables/usePersistence'
import { __resetCrossTabForTest, type FlowChange } from '@/services/crossTab'

// The other tab: its own channel on the same name.
let other: BroadcastChannel
let heard: FlowChange[]
const settle = () => new Promise((r) => setTimeout(r, 30))
const tell = async (change: FlowChange) => { other.postMessage(change); await settle() }
const stored = (id: string, name: string) => ({ id, name, description: '', nodes: [], edges: [], createdAt: new Date(), updatedAt: new Date(), open: true })

let flows: ReturnType<typeof useFlowsStore>
let persistence: ReturnType<typeof usePersistence>
beforeEach(async () => {
  db.clear()
  __resetCrossTabForTest()
  setActivePinia(createPinia())
  flows = useFlowsStore()
  heard = []
  other = new BroadcastChannel('latch-flows')
  other.onmessage = (e) => heard.push(e.data)
  db.set('A', stored('A', 'Shared'))
  db.set('B', stored('B', 'Other'))
  persistence = usePersistence()
  await persistence.initialize()
})
afterEach(() => { other.close(); __resetCrossTabForTest() })

describe('flows between tabs', () => {
  it('tells the other tabs when this one saves or deletes a flow', async () => {
    await persistence.saveFlow('A')
    await persistence.deleteFlow('B')
    await settle()
    expect(heard).toEqual([{ kind: 'saved', flowId: 'A' }, { kind: 'deleted', flowId: 'B' }])
  })

  it("takes the other tab's save: a newer copy, or a new flow", async () => {
    db.set('A', stored('A', 'Renamed elsewhere'))
    db.set('C', stored('C', 'Made elsewhere'))
    await tell({ kind: 'saved', flowId: 'A' })
    await tell({ kind: 'saved', flowId: 'C' })
    expect(flows.getFlowById('A')?.name).toBe('Renamed elsewhere')
    expect(flows.getFlowById('C')?.name).toBe('Made elsewhere')
  })

  it("drops a flow the other tab deleted, so this tab can't bring it back", async () => {
    db.delete('B')
    await tell({ kind: 'deleted', flowId: 'B' })
    expect(flows.getFlowById('B')).toBeUndefined()
  })

  it('keeps unsaved edits here, and says why', async () => {
    const notify = vi.spyOn(useUIStore(), 'notify')
    flows.setActiveFlow('A')
    flows.renameFlow('A', 'Edited here')
    flows.markDirty()
    db.set('A', stored('A', 'Renamed elsewhere'))
    await tell({ kind: 'saved', flowId: 'A' })
    expect(flows.getFlowById('A')?.name).toBe('Edited here')
    db.delete('A')
    await tell({ kind: 'deleted', flowId: 'A' })
    expect(flows.getFlowById('A')?.name).toBe('Edited here')
    expect(notify).toHaveBeenCalledTimes(2)
  })
})
