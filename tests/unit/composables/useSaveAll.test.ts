/** What the header's Save says: that it saved only when it did. */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const io = vi.hoisted(() => ({ fail: false }))
vi.mock('@/services/database', () => ({
  flowStorage: {
    getAll: async () => [],
    getById: async () => undefined,
    save: async () => { if (io.fail) throw new Error('disk full') },
  },
  settingsStorage: { get: async () => undefined, save: async () => {}, getDefaults: () => ({}) },
  initializeDatabase: async () => {},
}))

import { __resetSaveStatusForTest } from '@/composables/usePersistence'
import { useSaveAll } from '@/composables/useSaveAll'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'

describe('Save', () => {
  beforeEach(() => {
    io.fail = false
    setActivePinia(createPinia())
    __resetSaveStatusForTest()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const flows = useFlowsStore()
    flows.renameFlow(flows.createFlow('Mine').id, 'Mine, edited')
  })

  it("says it saved when it did, and that it couldn't each time it couldn't", async () => {
    const said = vi.spyOn(useUIStore(), 'notify')
    const { saveAll } = useSaveAll()

    io.fail = true
    await saveAll()
    await saveAll()
    expect(said.mock.calls.map(([, kind]) => kind)).toEqual(['error', 'error'])
    expect(said.mock.calls[1][0]).toContain('disk full')

    io.fail = false
    await saveAll()
    expect(said).toHaveBeenCalledTimes(3)
    expect(said.mock.lastCall).toEqual([expect.stringContaining('All flows saved'), 'success'])
  })
})
