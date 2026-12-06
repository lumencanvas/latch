import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { features, loaded } = vi.hoisted(() => ({ features: vi.fn(async (t: string) => Array.from({ length: 384 }, (_, i) => (t.length % 7 === i % 7 ? 1 : 0))), loaded: { on: false } }))
vi.mock('@/services/ai/AIInference', () => ({
  aiInference: { extractFeatures: features, isModelLoaded: (task: string, model: string) => loaded.on && task === 'feature-extraction' && model === 'Xenova/all-MiniLM-L6-v2' },
}))

import {
  __useTestSinks, closeMemory, forgetFlowMemories, forgetMemory, keepExchange, meaningReady, memoryCount, memoryName, openMemory, recallFor,
} from '@/services/ai/characterMemory'

/**
 * Character memory on the real @hackbuild/memory wasm core, kept in plain sinks that outlive a
 * close the way IndexedDB does.
 */

const NAME = memoryName('flowA', 'node1', 'Boxy')

beforeEach(() => {
  __useTestSinks(true)
  features.mockClear()
  loaded.on = false
})
afterEach(() => __useTestSinks(false))

describe('character memory', () => {
  it('keeps an exchange and recalls it in a later conversation, after closing', async () => {
    const a = openMemory(NAME, false)
    await keepExchange(a, 'My dog is called Biscuit and he loves the beach', 'What a lovely name for a dog!')
    closeMemory(a)

    const b = openMemory(NAME, false)
    expect(await memoryCount(b)).toBe(1)
    const r = await recallFor(b, 'what is my dog called?', { inView: ['what is my dog called?'] })
    expect(r.lines).toHaveLength(1)
    expect(r.lines[0]).toContain('Biscuit')
    expect(r.sent).toBe(`what is my dog called?\n[memory] ${r.lines[0]}`)
    expect(r.note).toMatch(/\[memory\]/)
    closeMemory(b)
  })

  it('a close right after a write keeps the write; what comes after the close is dropped', async () => {
    const a = openMemory(NAME, false)
    void keepExchange(a, 'we built a treehouse in the summer', 'It had a rope ladder.')
    closeMemory(a)
    await keepExchange(a, 'this one comes after the close', 'Dropped.')
    const b = openMemory(NAME, false)
    expect(await memoryCount(b)).toBe(1)
    closeMemory(b)
  })

  it("doesn't keep a message under three words, or recall what's still in the conversation", async () => {
    const h = openMemory(NAME, false)
    await keepExchange(h, 'hi', 'Hello!')
    expect(await memoryCount(h)).toBe(0)
    await keepExchange(h, 'I planted tomatoes in the garden', 'They will love the sun.')
    const said = ['I planted tomatoes in the garden', 'how are the tomatoes?']
    expect((await recallFor(h, 'how are the tomatoes?', { inView: said })).lines).toEqual([])
    expect((await recallFor(h, 'how are the tomatoes?', { inView: ['how are the tomatoes?'] })).lines).toHaveLength(1)
    closeMemory(h)
  })

  it('drops the memory used longest ago past the cap', async () => {
    const h = openMemory(NAME, false)
    await keepExchange(h, 'the first thing we talked about was kites', 'Kites!', 2)
    await keepExchange(h, 'the second thing we talked about was boats', 'Boats!', 2)
    await keepExchange(h, 'the third thing we talked about was trains', 'Trains!', 2)
    expect(await memoryCount(h)).toBe(2)
    expect((await recallFor(h, 'kites', { inView: [] })).lines).toEqual([])
    expect((await recallFor(h, 'trains', { inView: [] })).lines).toHaveLength(1)
    closeMemory(h)
  })

  it('Forget deletes it: opened again, it is empty', async () => {
    const h = openMemory(NAME, false)
    await keepExchange(h, 'my favourite colour is green', 'Green suits you.')
    await forgetMemory(NAME, h)
    expect(h.closed).toBe(true)
    const again = openMemory(NAME, false)
    expect(await memoryCount(again)).toBe(0)
    closeMemory(again)
  })

  it('recalls by meaning only while the model is loaded, and never loads it', async () => {
    expect(meaningReady()).toBe(false)
    const words = openMemory(NAME, false)
    await keepExchange(words, 'the lighthouse keeper waved at us', 'I waved back.')
    expect(features).not.toHaveBeenCalled()
    closeMemory(words)

    loaded.on = true
    expect(meaningReady()).toBe(true)
    const meaning = openMemory(NAME, true)
    await recallFor(meaning, 'who waved at us?', { inView: [] })
    expect(features).toHaveBeenCalled()
    expect(features.mock.calls.every((c) => (c as unknown[])[1] === 'Xenova/all-MiniLM-L6-v2')).toBe(true)
    closeMemory(meaning)
  })

  it("a deleted flow's memories go, and only that flow's", async () => {
    const mine = memoryName('flowA', 'n2', 'Boxy')
    const other = memoryName('flowAB', 'n1', 'Boxy')
    for (const name of [NAME, mine, other]) {
      const h = openMemory(name, false)
      await keepExchange(h, 'we talked about the moon tonight', 'The moon is bright.')
      closeMemory(h)
    }
    await forgetFlowMemories('flowA')
    for (const [name, left] of [[NAME, 0], [mine, 0], [other, 1]] as const) {
      const h = openMemory(name, false)
      expect(await memoryCount(h)).toBe(left)
      closeMemory(h)
    }
  })

  it("deletes a deleted flow's databases in this browser, and no one else's", async () => {
    __useTestSinks(false)
    const deleted: string[] = []
    const fake = {
      databases: async () => [
        { name: 'hackbuild-memory:latch:flowA:n1:Boxy' },
        { name: 'hackbuild-memory:latch:flowA:n2:Ada' },
        { name: 'hackbuild-memory:latch:flowAB:n1:Boxy' },
        { name: 'latch' },
      ],
      deleteDatabase: (name: string) => {
        deleted.push(name)
        const r: { onsuccess?: () => void } = {}
        setTimeout(() => r.onsuccess?.(), 0)
        return r
      },
    }
    vi.stubGlobal('indexedDB', fake)
    try {
      await forgetFlowMemories('flowA')
    } finally {
      vi.unstubAllGlobals()
    }
    expect(deleted.sort()).toEqual(['hackbuild-memory:latch:flowA:n1:Boxy', 'hackbuild-memory:latch:flowA:n2:Ada'])
  })
})
