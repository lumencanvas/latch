import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { useRuntimeStore } from '@/stores/runtime'
import { useRunningFrames, type RunningFramesOptions } from '@/composables/useRunningFrames'

let frames: Map<number, () => void>
let seq = 0
/** One turn of the browser's animation frames. A callback that throws is the window's error, not the others'. */
const turn = () => {
  const now = [...frames.values()]
  frames.clear()
  const failed: unknown[] = []
  for (const f of now) try { f() } catch (e) { failed.push(e) }
  return failed
}

beforeEach(() => {
  setActivePinia(createPinia())
  frames = new Map()
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => (frames.set(++seq, f), seq))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})
afterEach(() => vi.unstubAllGlobals())

const drawing = (draw: () => void, options?: RunningFramesOptions) =>
  mount(defineComponent({ setup: () => (useRunningFrames(draw, options), () => h('i')) }))

describe('useRunningFrames', () => {
  it('draws every frame while the flow runs, and only then', async () => {
    const draw = vi.fn(), idle = vi.fn(), stopped = vi.fn()
    drawing(draw, { idle, stopped })
    expect([draw.mock.calls.length, idle.mock.calls.length, frames.size]).toEqual([0, 1, 0])

    useRuntimeStore().start()
    await nextTick()
    turn(); turn()
    expect(draw).toHaveBeenCalledTimes(3)

    useRuntimeStore().stop()
    await nextTick()
    expect([frames.size, stopped.mock.calls.length, idle.mock.calls.length]).toEqual([0, 1, 1])
  })

  it('starts at once when the flow already runs, and ends with the component', () => {
    useRuntimeStore().start()
    const draw = vi.fn(), idle = vi.fn()
    const c = drawing(draw, { idle })
    expect([draw.mock.calls.length, idle.mock.calls.length, frames.size]).toEqual([1, 0, 1])
    c.unmount()
    expect(frames.size).toBe(0)
  })

  it('goes on after a frame that fails', () => {
    useRuntimeStore().start()
    let n = 0
    drawing(() => { if (++n === 2) throw new Error('an empty canvas') })
    expect(turn()).toEqual([new Error('an empty canvas')])
    turn(); turn()
    expect(n).toBe(4)
  })
})
