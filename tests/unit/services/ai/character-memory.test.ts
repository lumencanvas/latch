import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { features, loaded } = vi.hoisted(() => ({ features: vi.fn(async (t: string) => Array.from({ length: 384 }, (_, i) => (t.length % 7 === i % 7 ? 1 : 0))), loaded: { on: false } }))
vi.mock('@/services/ai/AIInference', () => ({
  aiInference: { extractFeatures: features, isModelLoaded: (task: string, model: string) => loaded.on && task === 'feature-extraction' && model === 'Xenova/all-MiniLM-L6-v2' },
}))

import {
  __useTestSinks, closeMemory, forgetFlowMemories, forgetMemory, keepExchange, meaningReady, memoryAlive, memoryBusy, memoryCount, memoryName, openMemory,
  recallFor, reopenMemory,
} from '@/services/ai/characterMemory'
import { __setDatabaseNameForTest } from '@/services/storageScope'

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

  it('brings back up to three notes for a message', async () => {
    const h = openMemory(NAME, false)
    for (const said of ['my garden has old roses', 'the garden shed needs paint', 'a fox visited our garden', 'garden snails ate every lettuce']) {
      await keepExchange(h, said, '')
    }
    expect((await recallFor(h, 'garden', { inView: [] })).lines).toHaveLength(3)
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

  it("a flow played from a link keeps its own memories, apart from your library's", async () => {
    const lib = openMemory(NAME, false)
    await keepExchange(lib, 'my secret plan is to paint the barn red', 'Your secret is safe.')
    closeMemory(lib)
    try {
      __setDatabaseNameForTest(`latch-play-${'a'.repeat(32)}`)
      const played = memoryName('flowA', 'node1', 'Boxy') // the same flow, node and card
      expect(played).toBe(`latch-play-${'a'.repeat(32)}:flowA:node1:Boxy`)
      const h = openMemory(played, false)
      expect(await memoryCount(h)).toBe(0)
      expect((await recallFor(h, 'what is my secret plan?', { inView: [] })).lines).toEqual([])
      closeMemory(h)
      __setDatabaseNameForTest(null) // the player before it has scoped its storage
      expect(memoryName('flowA', 'node1', 'Boxy')).toBe('')
    } finally {
      __setDatabaseNameForTest('latch')
    }
  })

  it('two nodes on one memory (two instances of a subflow) keep both their exchanges', async () => {
    const a = openMemory(NAME, false)
    const b = openMemory(NAME, false)
    await keepExchange(a, 'my dog is called Biscuit and loves the beach', 'A lovely dog.')
    await keepExchange(b, 'my cat is called Pepper and sleeps all day', 'A sleepy cat.')
    closeMemory(a)
    expect(memoryAlive(b)).toBe(true) // still open for the other
    expect(await memoryCount(b)).toBe(2)
    const r = await recallFor(b, 'what is my dog called?', { inView: [] })
    expect(r.lines.join(' ')).toContain('Biscuit')
    closeMemory(b)
    const c = openMemory(NAME, false)
    expect(await memoryCount(c)).toBe(2)
    closeMemory(c)
  })

  it('Forget from one node closes it for the others, which open it again empty', async () => {
    const a = openMemory(NAME, false)
    const b = openMemory(NAME, false)
    await keepExchange(a, 'we sailed to the island on Sunday', 'What an adventure.')
    await forgetMemory(NAME, a)
    expect(memoryAlive(b)).toBe(false)
    await keepExchange(b, 'this goes nowhere, it was closed', 'Dropped.')
    closeMemory(b)
    const c = openMemory(NAME, false)
    expect(await memoryCount(c)).toBe(0)
    closeMemory(c)
  })

  it('another tab holding the memory: this one keeps and recalls nothing, and tries again when asked', async () => {
    const held = new Set<string>()
    const requests: string[] = []
    const locks = {
      request: async (name: string, _o: unknown, cb: (lock: object | null) => unknown) => {
        requests.push(name)
        if (held.has(name)) return cb(null)
        held.add(name)
        try {
          return await cb({ name })
        } finally {
          held.delete(name)
        }
      },
    }
    Object.defineProperty(navigator, 'locks', { value: locks, configurable: true })
    try {
      held.add(`latch-memory:${NAME}`) // the other tab
      const h = openMemory(NAME, false)
      await keepExchange(h, 'the other tab has this memory open', 'Nothing kept here.')
      expect(memoryBusy(h)).toBe(true)
      expect(await memoryCount(h)).toBe(0)
      held.delete(`latch-memory:${NAME}`) // closed there
      const again = reopenMemory(h)
      await keepExchange(again, 'now this tab has the memory open', 'Kept.')
      expect([memoryBusy(again), await memoryCount(again)]).toEqual([false, 1])
      expect(held.has(`latch-memory:${NAME}`)).toBe(true) // held while open
      closeMemory(again)
      await forgetMemory('nothing') // lets the close settle
      await new Promise((r) => setTimeout(r, 0))
      expect(held.has(`latch-memory:${NAME}`)).toBe(false) // and let go when closed
    } finally {
      Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })
    }
  })

  it('opened by meaning while open by words, it opens again by meaning for every node holding it', async () => {
    const words = openMemory(NAME, false)
    await keepExchange(words, 'the lighthouse keeper waved at us', 'I waved back.')
    loaded.on = true
    const meaning = openMemory(NAME, true)
    expect(memoryAlive(words)).toBe(false) // its node opens it again, by meaning too
    await recallFor(meaning, 'who waved at us?', { inView: [] })
    expect(features).toHaveBeenCalled()
    closeMemory(words)
    closeMemory(meaning)
  })

  it("stops recalling by meaning when the model is unloaded, rather than loading it again", async () => {
    loaded.on = true
    const h = openMemory(NAME, true)
    await keepExchange(h, 'the lighthouse keeper waved at us', 'I waved back.')
    const calls = features.mock.calls.length
    expect(calls).toBeGreaterThan(0)
    loaded.on = false // unloaded in the AI Model Manager
    await keepExchange(h, 'the ferry left at noon from the pier', 'Right on time.')
    expect(features.mock.calls.length).toBe(calls) // the worker would load it: not asked
    expect((await recallFor(h, 'when did the ferry leave?', { inView: [] })).lines.join(' ')).toContain('ferry')
    closeMemory(h)
  })

  it("a message waits a little for what's remembered, then goes without", async () => {
    const words = openMemory(NAME, false)
    await keepExchange(words, 'we planted an apple tree by the fence', 'It will grow tall.')
    closeMemory(words)
    loaded.on = true
    features.mockImplementationOnce(() => new Promise(() => {})) // embedding the older memory never ends
    const h = openMemory(NAME, true)
    const t = Date.now()
    const r = await recallFor(h, 'what did we plant?', { inView: [], wait: 50 })
    expect(r.lines).toEqual([])
    expect(r.sent).toBe('what did we plant?')
    expect(Date.now() - t).toBeLessThan(1000)
    closeMemory(h)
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

  it('on a player page not yet scoped, deletes nothing (no scope would match every memory)', async () => {
    __useTestSinks(false)
    const deleted: string[] = []
    vi.stubGlobal('indexedDB', {
      databases: async () => [{ name: 'hackbuild-memory:latch:flowA:n1:Boxy' }, { name: 'hackbuild-memory:latch-play-aa:flowA:n1:Ada' }],
      deleteDatabase: (name: string) => {
        deleted.push(name)
        const r: { onsuccess?: () => void } = {}
        setTimeout(() => r.onsuccess?.(), 0)
        return r
      },
    })
    __setDatabaseNameForTest(null)
    try {
      await forgetFlowMemories('flowA')
    } finally {
      __setDatabaseNameForTest('latch')
      vi.unstubAllGlobals()
    }
    expect(deleted).toEqual([])
  })
})
