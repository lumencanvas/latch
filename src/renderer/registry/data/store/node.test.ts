import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ rows: new Map<string, { id: string; value: unknown }>(), puts: 0 }))
vi.mock('@/services/database', () => ({
  db: {
    store: {
      get: async (id: string) => h.rows.get(id),
      put: async (row: { id: string; value: unknown }) => { h.puts++; h.rows.set(row.id, row) },
      delete: async (id: string) => { h.rows.delete(id) },
    },
  },
}))
vi.mock('@/stores/flows', () => ({ useFlowsStore: () => ({ flows: [{ id: 'flowA', nodes: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'n4' }] }] }) }))

import spec from '@latch/engine-ts/nodes/data/store'
import { __resetStoreForTest, flushStore, storable } from '@/services/data/store'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its own database and flows mocks: the vectors come from node.vectors.ts, on the scripted table.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }

beforeEach(() => {
  resetNodeState()
  __resetStoreForTest()
  h.rows.clear()
  h.puts = 0
})

/** Run frames until the flows store and the value have loaded. */
async function settle(id: string, frame: Parameters<typeof runFrames>[1][number] = {}) {
  for (let i = 0; i < 3; i++) {
    await runFrames(spec, [frame], id)
    await flush()
  }
}

describe('store (Store)', () => {
  it('remembers on Set, persists it, and shares it with Stores of the same name', async () => {
    await settle('n1', { controls: { key: 'score' } })
    await runFrames(spec, [{ inputs: { value: 42, set: 1 }, controls: { key: 'score' } }], 'n1')
    const [other] = await runFrames(spec, [{ controls: { key: 'score' } }], 'n2')
    expect([other.get('value'), other.get('exists')]).toEqual([42, true])
    await flushStore()
    expect(h.rows.get('flowA\u001fscore')?.value).toBe(42)
  })

  it('reads what was remembered before a reload, and the first value seen is only a baseline', async () => {
    h.rows.set('flowA\u001fcount', { id: 'flowA\u001fcount', value: 7 })
    await settle('n3', { inputs: { value: 0 }, controls: { key: 'count' } }) // upstream restarted at 0
    const [o] = await runFrames(spec, [{ inputs: { value: 0 }, controls: { key: 'count' } }], 'n3')
    expect(o.get('value')).toBe(7)
    const [changed] = await runFrames(spec, [{ inputs: { value: 1 }, controls: { key: 'count' } }], 'n3')
    expect(changed.get('value')).toBe(1)
    expect(changed.get('changed')).toBe(1)
  })

  it('shares across flows with All flows, clears, and refuses what it cannot keep', async () => {
    await settle('n4', { controls: { key: 'k', scope: 'all' } })
    await runFrames(spec, [{ inputs: { value: { a: [1, 2] }, set: 1 }, controls: { key: 'k', scope: 'all' } }], 'n4')
    await flushStore()
    expect(h.rows.has('*\u001fk')).toBe(true)
    const [cleared] = await runFrames(spec, [{ inputs: { clear: 1, set: 0 }, controls: { key: 'k', scope: 'all' } }], 'n4')
    expect(cleared.get('exists')).toBe(false)
    const [bad] = await runFrames(spec, [{ inputs: { value: new Map(), set: 1 }, controls: { key: 'k', scope: 'all' } }], 'n4')
    expect(bad.get('error')).toMatch(/can't store/)
    expect([storable({ a: [1, 'x', null] }), storable(new Uint8Array(2)), storable(() => 1), storable(new Date())]).toEqual([true, true, false, false])
  })

  it('still saves a value that never stops changing, and saves at once on Stop', async () => {
    await settle('n2', { controls: { key: 'lfo' } })
    const t0 = Date.now()
    let v = 0
    while (Date.now() - t0 < 500) { // a value changing every frame for half a second (Set unwired)
      await runFrames(spec, [{ inputs: { value: ++v }, controls: { key: 'lfo' } }], 'n2')
      await new Promise((r) => setTimeout(r, 16))
    }
    expect(h.puts).toBeGreaterThanOrEqual(2) // the old debounce never fired while it kept changing
    await runFrames(spec, [{ inputs: { value: 9999 }, controls: { key: 'lfo' } }], 'n2')
    resetNodeState() // Stop
    await flush()
    expect(h.rows.get('flowA\u001flfo')?.value).toBe(9999)
  })

  it('says when the remembered value has been read', async () => {
    const [first] = await runFrames(spec, [{ controls: { key: 'r' } }], 'n3')
    expect(first.get('ready')).toBe(false)
    await settle('n3', { controls: { key: 'r' } })
    const [later] = await runFrames(spec, [{ controls: { key: 'r' } }], 'n3')
    expect(later.get('ready')).toBe(true)
  })

  it('writes a value changing every frame once, after it settles', async () => {
    await settle('n1', { controls: { key: 'slider' } })
    // A Set pulse every other frame (triggers fire on the rising edge).
    for (let v = 1; v <= 10; v++) await runFrames(spec, [{ inputs: { value: v / 10, set: 1 }, controls: { key: 'slider' } }, { inputs: { value: v / 10, set: 0 }, controls: { key: 'slider' } }], 'n1')
    await new Promise((r) => setTimeout(r, 260))
    expect(h.puts).toBe(1)
    expect(h.rows.get('flowA\u001fslider')?.value).toBe(1)
  })
})

describe('store names', () => {
  it('an empty wired Name keeps the typed one, not the shared default', async () => {
    await settle('n1', { controls: { key: 'score' } })
    await settle('n3', { controls: { key: 'my-value' } })
    await runFrames(spec, [{ inputs: { value: 5, set: 1, key: '' }, controls: { key: 'score' } }], 'n1')
    const [same] = await runFrames(spec, [{ controls: { key: 'score' } }], 'n2')
    const [dflt] = await runFrames(spec, [{ controls: { key: 'my-value' } }], 'n3')
    expect([same.get('value'), dflt.get('exists')]).toEqual([5, false])
  })
})
