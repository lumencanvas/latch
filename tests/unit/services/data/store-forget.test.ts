import { describe, it, expect, beforeEach, vi } from 'vitest'

type Row = { id: string; scope: string; value: unknown }
const h = vi.hoisted(() => ({ rows: new Map<string, Row>(), slowPuts: false }))
const tick = () => new Promise((r) => setTimeout(r, 0))
vi.mock('@/services/database', () => ({
  db: {
    store: {
      get: async (id: string) => h.rows.get(id),
      put: async (row: Row) => {
        if (h.slowPuts) await tick()
        h.rows.set(row.id, row)
      },
      delete: async (id: string) => { h.rows.delete(id) },
      where: (field: 'scope') => ({
        equals: (v: string) => ({
          delete: async () => { for (const [id, r] of h.rows) if (r[field] === v) h.rows.delete(id) },
        }),
      }),
    },
  },
}))

import { __resetStoreForTest, flushStore, forgetFlowValues, readStored, writeStored } from '@/services/data/store'

const scopes = () => [...h.rows.values()].map((r) => r.scope).sort()

describe('a deleted flow takes its Store values with it (R7)', () => {
  beforeEach(() => {
    __resetStoreForTest()
    h.rows.clear()
    h.slowPuts = false
  })

  it("drops the flow's saved, waiting and cached values; other flows' and shared ones stay", async () => {
    writeStored('flowA', 'k', 1)
    writeStored('*', 'k', 2)
    writeStored('flowB', 'k', 3)
    await flushStore()
    expect(scopes()).toEqual(['*', 'flowA', 'flowB'])

    writeStored('flowA', 'later', 4) // not written yet
    await forgetFlowValues('flowA')
    await flushStore()
    expect(scopes()).toEqual(['*', 'flowB'])

    // A flow imported later with the same id starts empty.
    const e = readStored('flowA', 'k')
    await tick()
    expect(e.exists).toBe(false)
    expect(readStored('flowB', 'k').value).toBe(3)
  })

  it('waits for a write already on its way, so it cannot land after the delete', async () => {
    h.slowPuts = true
    writeStored('flowA', 'k', 1)
    const flushing = flushStore()
    await forgetFlowValues('flowA')
    await flushing
    expect(scopes()).toEqual([])
  })

  it("never clears the values shared by all flows", async () => {
    writeStored('*', 'k', 2)
    await flushStore()
    await forgetFlowValues('*')
    expect(scopes()).toEqual(['*'])
  })
})
