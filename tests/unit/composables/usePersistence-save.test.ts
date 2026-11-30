import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

// An in-memory IndexedDB stand-in: what's in `db` is what another LATCH tab would see.
const db = new Map<string, { id: string; name: string } & Record<string, unknown>>()
const io = { delay: 0, fail: false }
vi.mock('@/services/database', () => ({
  flowStorage: {
    getAll: async () => [...db.values()],
    getById: async (id: string) => db.get(id),
    save: async (flow: { id: string; name: string }) => {
      const copy = JSON.parse(JSON.stringify(flow))
      if (io.delay) await new Promise((r) => setTimeout(r, io.delay))
      if (io.fail) throw new Error('disk full')
      db.set(flow.id, copy)
    },
    delete: async (id: string) => { db.delete(id) },
    deleteAll: async () => db.clear(),
  },
  settingsStorage: { get: async () => undefined, save: async () => {}, getDefaults: () => ({}) },
  initializeDatabase: async () => {},
}))

import { useFlowsStore } from '@/stores/flows'
import { usePersistence } from '@/composables/usePersistence'

let flows: ReturnType<typeof useFlowsStore>

beforeEach(() => {
  db.clear()
  Object.assign(io, { delay: 0, fail: false })
  setActivePinia(createPinia())
  flows = useFlowsStore()
})

// Two tabs on one origin each hold every flow in memory. Save in one tab must not write flows it
// hasn't changed: that brought back flows deleted in the other tab and overwrote its newer edits.
describe('Save writes only flows this tab changed', () => {
  it("doesn't bring back a flow another tab deleted", async () => {
    const { saveChangedFlows, saveFlow } = usePersistence()
    const kept = flows.createFlow('Kept')
    const gone = flows.createFlow('Deleted elsewhere')
    await saveFlow(kept.id)
    await saveFlow(gone.id)
    db.delete(gone.id) // the other tab deletes it

    flows.setActiveFlow(kept.id)
    flows.renameFlow(kept.id, 'Kept, edited')
    flows.markDirty()
    await saveChangedFlows()

    expect(db.has(gone.id)).toBe(false)
    expect(db.get(kept.id)?.name).toBe('Kept, edited')
  })

  it("doesn't overwrite another tab's newer edit with this tab's stale copy", async () => {
    const { saveChangedFlows, saveFlow } = usePersistence()
    const flow = flows.createFlow('Shared')
    await saveFlow(flow.id)
    db.set(flow.id, { ...db.get(flow.id)!, name: 'Edited in the other tab' })

    await saveChangedFlows()
    expect(db.get(flow.id)?.name).toBe('Edited in the other tab')
  })

  it('still writes imported flows (an import marks them as changed)', async () => {
    const { saveChangedFlows, saveFlow } = usePersistence()
    const source = flows.createFlow('Source')
    await saveFlow(source.id)
    const json = flows.exportFlow(source.id)
    db.clear()

    const report = flows.importFlows(json, { replace: false, codePolicy: 'trust' })
    expect(report.success).toBe(true)
    const single = flows.importFlow(json)!
    await saveChangedFlows()

    for (const id of [...report.flowIds!, single.id]) expect(db.has(id)).toBe(true)
    expect(db.has(source.id)).toBe(false) // unchanged here, so not written
  })

  it('keeps an edit made while a save is being written (it stays changed, for the next save)', async () => {
    const { saveChangedFlows } = usePersistence()
    const flow = flows.createFlow('Busy')
    flows.markDirty()
    io.delay = 30
    const saving = saveChangedFlows()
    await new Promise((r) => setTimeout(r, 5))
    flows.renameFlow(flow.id, 'Busy, edited mid-save')
    flows.markDirty()
    await saving
    expect(db.get(flow.id)?.name).toBe('Busy') // the snapshot
    expect(flows.getFlowById(flow.id)!.dirty).toBe(true) // the edit isn't forgotten
    io.delay = 0
    await saveChangedFlows()
    expect(db.get(flow.id)?.name).toBe('Busy, edited mid-save')
  })

  it('keeps a flow changed when its write fails', async () => {
    const { saveChangedFlows, saveFlow } = usePersistence()
    const flow = flows.createFlow('Unlucky')
    flows.markDirty()
    io.fail = true
    await saveChangedFlows()
    expect(flows.getFlowById(flow.id)!.dirty).toBe(true)
    flows.markDirty()
    await saveFlow(flow.id)
    expect(flows.getFlowById(flow.id)!.dirty).toBe(true)
  })
})
