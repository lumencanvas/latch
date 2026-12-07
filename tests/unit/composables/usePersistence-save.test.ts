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

const { forget, forgetMemories } = vi.hoisted(() => ({ forget: vi.fn(async () => {}), forgetMemories: vi.fn(async () => {}) }))
vi.mock('@/services/data/store', async (orig) => ({ ...(await orig<object>()), forgetFlowValues: forget }))
vi.mock('@/services/ai/characterMemory', async (orig) => ({ ...(await orig<object>()), forgetFlowMemories: forgetMemories }))

import { useFlowsStore } from '@/stores/flows'
import { usePersistence, useSaveStatus, autosaveDelay, __resetSaveStatusForTest, AUTOSAVE_MAX_MS } from '@/composables/usePersistence'
import { useUIStore } from '@/stores/ui'

let flows: ReturnType<typeof useFlowsStore>

beforeEach(() => {
  db.clear()
  Object.assign(io, { delay: 0, fail: false })
  setActivePinia(createPinia())
  flows = useFlowsStore()
  __resetSaveStatusForTest()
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

describe('a save that keeps failing', () => {
  it('is shown to every caller (the status bar), once as a toast, until a save works', async () => {
    const notify = vi.spyOn(useUIStore(), 'notify')
    const { saveChangedFlows } = usePersistence()
    const { saveError, saveFailures } = useSaveStatus() // what the status bar reads
    flows.createFlow('A')
    flows.createFlow('B')
    for (const f of flows.flows) f.dirty = true
    io.fail = true
    await saveChangedFlows()
    expect(saveError.value).toBe('disk full')
    expect(saveFailures.value).toBe(1) // one pass is one try, however many flows failed
    await saveChangedFlows()
    expect(saveFailures.value).toBe(2)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][1]).toBe('error')

    io.fail = false
    await saveChangedFlows()
    expect([saveError.value, saveFailures.value]).toEqual([null, 0])
    expect(flows.flows.every((f) => !f.dirty)).toBe(true)
  })

  it('backs autosave off: 2 s, then doubling up to a minute', () => {
    expect([0, 1, 2, 3].map(autosaveDelay)).toEqual([2000, 4000, 8000, 16000])
    expect(autosaveDelay(20)).toBe(AUTOSAVE_MAX_MS)
  })

  it('autosave retries less often while it fails', async () => {
    vi.useFakeTimers()
    try {
      const writes = vi.fn()
      const { initialize } = usePersistence()
      await initialize()
      const flow = flows.createFlow('Full disk')
      flows.setActiveFlow(flow.id)
      await vi.advanceTimersByTimeAsync(2100) // the flow-added save
      io.fail = true
      const { flowStorage } = await import('@/services/database')
      const save = flowStorage.save
      flowStorage.save = async (f) => { writes(); return save(f) }
      flows.renameFlow(flow.id, 'Edited')
      flows.markDirty()
      await vi.advanceTimersByTimeAsync(2100)
      expect(writes).toHaveBeenCalledTimes(1) // first try after 2 s
      await vi.advanceTimersByTimeAsync(3000)
      expect(writes).toHaveBeenCalledTimes(1) // the next waits 4 s, not 2
      await vi.advanceTimersByTimeAsync(1100)
      expect(writes).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(7000)
      expect(writes).toHaveBeenCalledTimes(2) // then 8 s
      await vi.advanceTimersByTimeAsync(1100)
      expect(writes).toHaveBeenCalledTimes(3)
      flowStorage.save = save
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('MIDI and key mappings in the browser store', () => {
  it('are saved with the flow and come back, minus malformed ones', async () => {
    const { saveFlow } = usePersistence()
    const flow = flows.createFlow('Mapped')
    const good = { id: 'b1', nodeId: 'n1', controlId: 'amount', source: { kind: 'key' as const, code: 'KeyF', label: 'F' } }
    flow.bindings = [good]
    await saveFlow(flow.id)
    expect(db.get(flow.id)!.bindings).toEqual([good])
    db.set(flow.id, { ...db.get(flow.id)!, bindings: [good, { id: 'b2', nodeId: 'n1', controlId: '_codeDisabled', source: good.source }] })
    setActivePinia(createPinia())
    flows = useFlowsStore()
    await usePersistence().loadFlows()
    expect(flows.getFlowById(flow.id)!.bindings).toEqual([good])
  })

describe('a failed save whose flow is gone (review 1.8.1)', () => {
  it('stops saying Not saved once nothing is left unsaved', async () => {
    const { saveChangedFlows } = usePersistence()
    const flow = flows.createFlow('Doomed')
    flow.dirty = true
    io.fail = true
    await saveChangedFlows()
    expect(useSaveStatus().saveError.value).toBe('disk full')
    flows.deleteFlow(flow.id)
    for (const f of flows.flows) f.dirty = false
    await saveChangedFlows()
    expect(useSaveStatus().saveError.value).toBeNull()
  })
})
})

describe('deleting a flow', () => {
  it('takes its Store values with it (R7)', async () => {
    const { saveFlow, deleteFlow } = usePersistence()
    const flow = flows.createFlow('Going')
    await saveFlow(flow.id)
    forget.mockClear()
    await deleteFlow(flow.id)
    expect(db.has(flow.id)).toBe(false)
    expect(forget).toHaveBeenCalledWith(flow.id)
  })

  it("deletes what the flow's characters remember", async () => {
    const { saveFlow, deleteFlow } = usePersistence()
    const flow = flows.createFlow('Talking')
    await saveFlow(flow.id)
    forgetMemories.mockClear()
    await deleteFlow(flow.id)
    expect(forgetMemories).toHaveBeenCalledWith(flow.id)
  })

  it('takes the flow out of memory first, so its nodes cannot write those values back meanwhile', async () => {
    const { saveFlow, deleteFlow } = usePersistence()
    const flow = flows.createFlow('Going too')
    await saveFlow(flow.id)
    let stillThere: boolean | null = null
    forget.mockImplementationOnce(async () => { stillThere = !!flows.getFlowById(flow.id) })
    await deleteFlow(flow.id)
    expect(stillThere).toBe(false)
  })
})
