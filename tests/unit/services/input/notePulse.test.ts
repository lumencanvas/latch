import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useRuntimeStore } from '@/stores/runtime'
import { clearAfterAFrame } from '@/services/input/notePulse'

describe("a Keyboard's Note On", () => {
  let runtime: ReturnType<typeof useRuntimeStore>
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    runtime = useRuntimeStore()
    runtime.status = 'running'
  })
  afterEach(() => vi.useRealTimers())

  it('stays on past 50 ms until a whole frame has run since the press (10 fps)', () => {
    const clear = vi.fn()
    clearAfterAFrame('k', clear)
    vi.advanceTimersByTime(60)
    expect(clear).not.toHaveBeenCalled() // no frame yet
    runtime.frameCount++ // the frame under way at the press ends
    vi.advanceTimersByTime(40)
    expect(clear).not.toHaveBeenCalled()
    runtime.frameCount++ // a whole frame after it
    vi.advanceTimersByTime(16)
    expect(clear).toHaveBeenCalledTimes(1)
  })

  it('at 60 fps it clears after 50 ms, as before', () => {
    const clear = vi.fn()
    clearAfterAFrame('k', clear)
    runtime.frameCount += 3
    vi.advanceTimersByTime(49)
    expect(clear).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(clear).toHaveBeenCalledTimes(1)
  })

  it('a second press takes over: the first one does not clear it under the second', () => {
    const first = vi.fn()
    const second = vi.fn()
    clearAfterAFrame('k', first)
    vi.advanceTimersByTime(30)
    clearAfterAFrame('k', second)
    runtime.frameCount += 2
    vi.advanceTimersByTime(30)
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled() // 30 ms since the second press
    vi.advanceTimersByTime(20)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
  })

  it('stopped, it clears after 50 ms (no frames come)', () => {
    runtime.status = 'stopped'
    const clear = vi.fn()
    clearAfterAFrame('k', clear)
    vi.advanceTimersByTime(50)
    expect(clear).toHaveBeenCalledTimes(1)
  })
})
