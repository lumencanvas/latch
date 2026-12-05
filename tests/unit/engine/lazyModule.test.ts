import { describe, it, expect, vi } from 'vitest'
import { lazyModule } from '@/engine/lazyModule'

/** A node's lazily loaded library: once, a failure said and retried after a pause, never every frame. */
describe('lazyModule', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0))

  it('loads once, however often it is asked for', async () => {
    const importer = vi.fn(async () => ({ lib: 1 }))
    const m = lazyModule('the library', importer)
    expect(m.get()).toBeNull()
    expect(m.get()).toBeNull()
    const [a, b] = await Promise.all([m.load(), m.load()])
    expect(a).toBe(b)
    await flush()
    expect(m.get()).toEqual({ lib: 1 })
    expect(importer).toHaveBeenCalledTimes(1)
    expect(m.error()).toBeNull()
  })

  it('a failed load says why and is tried again only after the pause', async () => {
    let t = 0
    let fail = true
    const importer = vi.fn(async () => {
      if (fail) throw new TypeError('Failed to fetch dynamically imported module')
      return { lib: 2 }
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const m = lazyModule('the particle library', importer, { retryMs: 10_000, now: () => t })
    m.get()
    await flush()
    expect(m.error()).toMatch(/Couldn't load the particle library\. If LATCH was just updated, reload the page\./)
    for (let i = 0; i < 60; i++) {
      t += 16
      expect(m.get()).toBeNull()
    }
    await flush()
    expect(importer).toHaveBeenCalledTimes(1) // not sixty times a second
    await expect(m.load()).rejects.toThrow(/reload the page/)
    expect(importer).toHaveBeenCalledTimes(1)
    fail = false
    t += 10_000
    m.get()
    await flush()
    expect(importer).toHaveBeenCalledTimes(2)
    expect(m.get()).toEqual({ lib: 2 })
    expect(m.error()).toBeNull()
    warn.mockRestore()
  })
})
