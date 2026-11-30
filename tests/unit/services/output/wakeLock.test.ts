import { describe, it, expect, beforeEach, vi } from 'vitest'
import { getScreenAwakeState, holdScreenAwake, resetScreenAwake } from '@/services/output/wakeLock'

class FakeSentinel {
  released = false
  private fns: Array<() => void> = []
  addEventListener(_t: string, fn: () => void) { this.fns.push(fn) }
  release = vi.fn(async () => { this.released = true; this.fns.forEach((f) => f()) })
}
let sentinels: FakeSentinel[]
let refuse = false
const flush = () => new Promise((r) => setTimeout(r, 0))
const setVisible = (v: boolean) => {
  Object.defineProperty(document, 'visibilityState', { value: v ? 'visible' : 'hidden', configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  resetScreenAwake()
  sentinels = []
  refuse = false
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: { request: vi.fn(async () => { if (refuse) throw new Error('battery'); const s = new FakeSentinel(); sentinels.push(s); return s }) },
  })
})

describe('screen wake lock', () => {
  it('shares one lock between holders and releases it with the last', async () => {
    const a = holdScreenAwake()
    const b = holdScreenAwake()
    await flush()
    expect(sentinels).toHaveLength(1)
    expect(getScreenAwakeState()).toBe('on')
    a()
    a() // twice is harmless
    expect(sentinels[0].release).not.toHaveBeenCalled()
    b()
    expect(sentinels[0].release).toHaveBeenCalled()
    expect(getScreenAwakeState()).toBe('off')
  })

  it('asks again when the page comes back after the browser dropped the lock', async () => {
    const release = holdScreenAwake()
    await flush()
    setVisible(false)
    await sentinels[0].release() // the browser releases on hide
    expect(getScreenAwakeState()).toBe('waiting')
    setVisible(true)
    await flush()
    expect(sentinels).toHaveLength(2)
    expect(getScreenAwakeState()).toBe('on')
    release()
    setVisible(false)
    setVisible(true)
    await flush()
    expect(sentinels).toHaveLength(2) // no longer held: no new request
  })

  it('reports a refusal, and unsupported browsers', async () => {
    refuse = true
    const release = holdScreenAwake()
    await flush()
    expect(getScreenAwakeState()).toBe('refused')
    release()
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: undefined })
    holdScreenAwake()
    expect(getScreenAwakeState()).toBe('unsupported')
  })
})

describe('screen wake lock in the desktop app', () => {
  it('asks the main process once each way, and stays on while hidden', async () => {
    const keepAwake = vi.fn(async (on: boolean) => on)
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: { power: { keepAwake } } })
    try {
      const a = holdScreenAwake()
      const b = holdScreenAwake()
      await flush()
      expect(keepAwake.mock.calls).toEqual([[true]])
      expect(getScreenAwakeState()).toBe('on')
      setVisible(false)
      setVisible(true)
      await flush()
      expect(keepAwake).toHaveBeenCalledTimes(1)
      a()
      b()
      await flush()
      expect(keepAwake.mock.calls).toEqual([[true], [false]])
      expect(getScreenAwakeState()).toBe('off')
    } finally {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  })
})
