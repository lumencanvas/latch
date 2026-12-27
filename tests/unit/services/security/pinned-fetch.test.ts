/** pinnedFetch: a download runs or is kept only when it is exactly the pinned file. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { __resetPinnedForTest, besideThePage, fetchPinned, pinnedBlobUrl, PinMismatchError, type Pin } from '@/services/security/pinnedFetch'

const good = new TextEncoder().encode('export default function factory() {}')
const pin: Pin = { url: 'https://cdn.example/rt@1/loader.mjs', type: 'text/javascript', size: good.length, sha256: createHash('sha256').update(good).digest('base64') }

let served: Uint8Array
let fetches: number
const store = new Map<string, Uint8Array>()

beforeEach(() => {
  __resetPinnedForTest()
  served = good
  fetches = 0
  store.clear()
  vi.stubGlobal('fetch', vi.fn(async () => { fetches++; return new Response(served.slice()) }))
  vi.stubGlobal('caches', {
    has: async () => true,
    open: async () => ({
      match: async (url: string) => (store.has(url) ? new Response(store.get(url)!.slice()) : undefined),
      put: async (url: string, r: Response) => { store.set(url, new Uint8Array(await r.arrayBuffer())) },
      delete: async (url: string) => store.delete(url),
    }),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('pinnedFetch', () => {
  it('returns the pinned file and keeps it, then serves it from the cache', async () => {
    expect(await fetchPinned(pin)).toEqual(good)
    expect(store.has(pin.url)).toBe(true)
    expect(await fetchPinned(pin)).toEqual(good)
    expect(fetches).toBe(1)
  })

  it('refuses a file that is not the pinned one, same size or not, and keeps nothing', async () => {
    served = new TextEncoder().encode('export default function evil() {}!')
    await expect(fetchPinned({ ...pin, size: served.length })).rejects.toBeInstanceOf(PinMismatchError) // right size, other bytes
    served = new TextEncoder().encode('<!doctype html><title>captive portal</title>')
    await expect(fetchPinned(pin, { what: 'The runtime' })).rejects.toThrow(/The runtime's download .* not run/)
    expect(store.size).toBe(0)
  })

  it('replaces a bad cached copy with a good download', async () => {
    store.set(pin.url, new TextEncoder().encode('tampered'))
    expect(await fetchPinned(pin)).toEqual(good)
    expect(store.get(pin.url)).toEqual(good)
    expect(fetches).toBe(1)
  })

  it('replaces a cached copy that cannot be read', async () => {
    const unreadable = { arrayBuffer: async () => { throw new DOMException('The entry is gone', 'NotReadableError') } }
    const deleted: string[] = []
    vi.stubGlobal('caches', {
      open: async () => ({
        match: async (url: string) => (store.has(url) ? new Response(store.get(url)!.slice()) : unreadable),
        put: async (url: string, r: Response) => { store.set(url, new Uint8Array(await r.arrayBuffer())) },
        delete: async (url: string) => { deleted.push(url); return store.delete(url) },
      }),
    })
    expect(await fetchPinned(pin)).toEqual(good)
    expect(deleted).toEqual([pin.url])
    expect(fetches).toBe(1)
    expect(await fetchPinned(pin)).toEqual(good) // the good copy is kept now
    expect(fetches).toBe(1)
  })

  it('shares one download between callers, and retries after a failure', async () => {
    const [a, b] = await Promise.all([fetchPinned(pin), fetchPinned(pin)])
    expect(a).toEqual(b)
    expect(fetches).toBe(1)
    store.clear()
    served = new Uint8Array(3)
    await expect(fetchPinned(pin)).rejects.toThrow()
    served = good
    expect(await fetchPinned(pin)).toEqual(good)
  })

  it('makes one blob: URL per file and keeps it', async () => {
    const make = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:x')
    expect(await pinnedBlobUrl(pin)).toBe('blob:x')
    expect(await pinnedBlobUrl(pin)).toBe('blob:x')
    expect(make).toHaveBeenCalledTimes(1)
    make.mockRestore()
  })
})

describe("the desktop app's own copies", () => {
  const own = `app://latch/${besideThePage(pin)}`
  let asked: string[]
  let beside: Uint8Array | null
  beforeEach(() => {
    asked = []
    beside = good
    vi.stubGlobal('origin', 'app://latch')
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      asked.push(url)
      if (url.startsWith('app://')) return beside ? new Response(beside.slice()) : new Response('Not found', { status: 404 })
      return new Response(served.slice())
    }))
  })

  it('uses the one it came with, and drops a download it no longer needs', async () => {
    store.set(pin.url, good)
    expect(await fetchPinned(pin)).toEqual(good)
    expect(asked).toEqual([own])
    await vi.waitFor(() => expect(store.size).toBe(0))
  })

  it('downloads one it lacks, or whose copy is not the pinned file', async () => {
    beside = null
    expect(await fetchPinned(pin)).toEqual(good)
    expect(asked).toEqual([own, pin.url])
    __resetPinnedForTest()
    store.clear()
    beside = new TextEncoder().encode('damaged')
    expect(await fetchPinned(pin)).toEqual(good)
    expect(asked.slice(2)).toEqual([own, pin.url])
  })

  it('is never asked for by a page in a browser', async () => {
    vi.stubGlobal('origin', 'https://latch.design')
    await fetchPinned(pin)
    expect(asked).toEqual([pin.url])
  })
})
