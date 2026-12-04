/**
 * Libraries from 1.10.1 and before can hold two flows with the same node ids (the same file
 * imported twice, before imports renewed ids). Those builds showed a panel entry in every flow
 * holding its node but saved it in only one of them; since entries belong to their flow, the other
 * flow's panel came up empty. The first load gives each such flow its own copy, once.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const db = vi.hoisted(() => new Map<string, Record<string, unknown>>())
/** Writes to fail before they succeed again (a full disk). */
const disk = vi.hoisted(() => ({ failures: 0 }))
vi.mock('@/services/database', () => ({
  flowStorage: {
    getAll: async () => [...db.values()].map((f) => JSON.parse(JSON.stringify(f))),
    getById: async (id: string) => (db.has(id) ? JSON.parse(JSON.stringify(db.get(id))) : undefined),
    save: async (flow: { id: string }) => {
      if (disk.failures > 0) { disk.failures--; throw new Error('QuotaExceededError') }
      db.set(flow.id, JSON.parse(JSON.stringify(flow)))
    },
    delete: async (id: string) => { db.delete(id) },
  },
  settingsStorage: { get: async () => undefined, save: async () => {}, getDefaults: () => ({}) },
  initializeDatabase: async () => {},
}))

import { useNodesStore } from '@/stores/nodes'
import { useControlPanelStore } from '@/stores/controlPanel'
import { allNodes } from '@/registry'
import { usePersistence } from '@/composables/usePersistence'

const PER_FLOW = 'latch-control-panel-per-flow'
const exposed = { id: 'n1:value', nodeId: 'n1', controlId: 'value', label: 'Gain', group: 'default', order: 0, size: 'medium' }
const tile = { nodeId: 'n1:value', x: 2, y: 1, w: 3, h: 2 }

/** A flow record as 1.10.1 saved it; both hold node `n1`, only `withPanel` saved its entries. */
function stored(id: string, withPanel: boolean) {
  db.set(id, {
    id, name: id, description: '', edges: [], createdAt: new Date(), updatedAt: new Date(), open: true,
    nodes: [{ id: 'n1', type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: 'constant', value: 1 }, nodeVersion: 1 }],
    ...(withPanel ? { controlPanel: { exposed: [exposed], layout: [tile] } } : {}),
  })
}

/** A fresh page: new stores, the library loaded from the database. */
async function load() {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  const persistence = usePersistence()
  await persistence.initialize()
  return persistence
}

beforeEach(() => {
  db.clear()
  disk.failures = 0
  localStorage.clear()
  localStorage.setItem('latch-control-panel-in-flows', '1') // the old browser-global entries were imported long ago
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('two flows sharing node ids, from before entries had a flow', () => {
  it('each shows the panel it showed before, saved in it, once', async () => {
    stored('A', false)
    stored('B', true)
    await usePersistence().initialize()
    const cp = useControlPanelStore()
    for (const id of ['A', 'B']) {
      expect(cp.exposedIn(id), id).toEqual([expect.objectContaining({ label: 'Gain' })])
      expect(cp.tilesIn(id), id).toEqual([expect.objectContaining({ nodeId: 'n1:value', x: 2, y: 1 })])
    }
    expect((db.get('A')!.controlPanel as { exposed: unknown[] }).exposed).toEqual([expect.objectContaining({ label: 'Gain' })])
    expect(localStorage.getItem(PER_FLOW)).toBe('1')
  })

  it('once done, a flow whose entries were taken out later stays without them', async () => {
    localStorage.setItem(PER_FLOW, '1')
    stored('A', false)
    stored('B', true)
    await usePersistence().initialize()
    const cp = useControlPanelStore()
    expect(cp.exposedIn('A')).toEqual([])
    expect(cp.exposedIn('B')).toHaveLength(1)
  })

  it("if the first save fails, it's marked done by the next save that succeeds", async () => {
    stored('A', false)
    stored('B', true)
    disk.failures = 1 // the first load's save of A fails
    const persistence = await load()
    expect(localStorage.getItem(PER_FLOW)).toBeNull() // not saved yet: not done
    expect(await persistence.saveDirtyFlows()).toBe(true) // autosave's retry
    expect(localStorage.getItem(PER_FLOW)).toBe('1')
    expect((db.get('A')!.controlPanel as { exposed: unknown[] }).exposed).toHaveLength(1)

    // The person takes Gain out of A's panel; it stays out after a reload.
    useControlPanelStore().unexposeControl('n1', 'value', 'A')
    await persistence.saveDirtyFlows()
    await load()
    expect(useControlPanelStore().exposedIn('A')).toEqual([])
    expect(useControlPanelStore().exposedIn('B')).toHaveLength(1)
  })
})
