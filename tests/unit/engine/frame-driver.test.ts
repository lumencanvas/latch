import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Node } from '@vue-flow/core'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { useRuntimeStore } from '@/stores/runtime'

/**
 * E10: the engine keeps running while hidden when something holds it awake (an output window,
 * recorder or schedule), driven by a worker clock; an output window's frames can drive tick().
 */
function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
}
const hide = (hidden: boolean) => {
  setHidden(hidden)
  document.dispatchEvent(new Event('visibilitychange'))
}
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('frame driver', () => {
  let engine: ExecutionEngine
  let frames = 0
  let tick: (() => void) | null
  let tickerHz: number | null
  let tickerStops = 0

  beforeEach(() => {
    setActivePinia(createPinia())
    engine = new ExecutionEngine(engineApp())
    frames = 0
    tick = null
    tickerHz = null
    tickerStops = 0
    engine.registerExecutor('count', () => {
      frames++
      return new Map()
    })
    engine.updateGraph([{ id: 'n', type: 'default', position: { x: 0, y: 0 }, data: { nodeType: 'count' } } as unknown as Node], [])
    engine.setHiddenTickerFactory((hz, onTick) => {
      tickerHz = hz
      tick = onTick
      return () => {
        tickerStops++
        tick = null
      }
    })
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    setHidden(false)
  })

  afterEach(() => {
    engine.stop()
    vi.unstubAllGlobals()
    setHidden(false)
  })

  it('goes on after a frame whose own hook fails, and says so once', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const booked: Array<(t: number) => void> = []
    vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => booked.push(f))
    let bad = true
    engine.registerLifecycles([{ label: 'flush', gc: () => {}, disposeAll: () => {}, beginFrame: () => { if (bad) throw new Error('port gone') } }])
    engine.start()
    let now = 0
    const next = async () => { booked.shift()?.((now += 17)); await flush() }
    await next()
    await next()
    expect([frames, booked.length, said.mock.calls.length]).toEqual([0, 1, 1])
    bad = false
    await next()
    expect([frames, booked.length]).toEqual([1, 1])
    bad = true
    await next()
    expect(said).toHaveBeenCalledTimes(2)
    said.mockRestore()
  })

  it('still pauses when hidden with nothing holding it awake', () => {
    engine.start()
    hide(true)
    expect(tick).toBeNull()
    expect(useRuntimeStore().isRunning).toBe(true)
  })

  it('keeps executing frames while hidden when held awake, then hands back to rAF', async () => {
    const release = engine.keepAwake('recorder')
    expect(engine.getKeepAwakeReasons()).toEqual(['recorder'])
    engine.start()
    hide(true)
    expect(tickerHz).toBe(60)
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    tick!()
    await flush()
    expect(frames).toBe(1)

    hide(false)
    expect(tick).toBeNull() // the worker clock stopped; rAF is back
    release()
    expect(engine.getKeepAwakeReasons()).toEqual([])
  })

  it('starts the hidden clock when a hold arrives after the page is hidden, and stops it on the last release', () => {
    engine.start()
    hide(true)
    expect(tick).toBeNull()
    const a = engine.keepAwake('window')
    const b = engine.keepAwake('schedule')
    expect(tick).not.toBeNull()
    a()
    expect(tick).not.toBeNull()
    b()
    b() // releasing twice is harmless
    expect(tick).toBeNull()
    expect(tickerStops).toBe(1)
  })

  it('runs a frame on every worker tick, even ones that arrive a little early', async () => {
    const now = vi.spyOn(performance, 'now')
    engine.keepAwake('recorder')
    engine.start()
    hide(true)
    for (const t of [1000, 1015.2, 1031, 1046.5]) {
      now.mockReturnValue(t)
      tick!()
      await flush()
    }
    expect(frames).toBe(4)
  })

  it('lets a visible output window drive while it ticks, then the worker clock takes over', async () => {
    const now = vi.spyOn(performance, 'now')
    engine.keepAwake('window')
    engine.start()
    hide(true)
    await engine.tick(1000)
    now.mockReturnValue(1020)
    tick!() // within 100 ms of the window's tick: stands down
    await flush()
    expect(frames).toBe(1)
    now.mockReturnValue(1200)
    tick!()
    await flush()
    expect(frames).toBe(2)
  })

  it('uses the target fps for the hidden clock when one is set', () => {
    engine.setTargetFps(30)
    engine.keepAwake('recorder')
    engine.start()
    hide(true)
    expect(tickerHz).toBe(30)
  })

  it('tick() drives frames only while the editor is hidden, capped and never overlapping', async () => {
    const now = vi.spyOn(performance, 'now')
    engine.start()
    await engine.tick(0)
    expect(frames).toBe(0) // the editor's own loop is running: no extra frames

    hide(true)
    await engine.tick(1000)
    await engine.tick(1005) // inside the 60 fps cap
    await engine.tick(1020)
    expect(frames).toBe(2)

    // A window tick and the worker clock at the same moment run one frame.
    engine.keepAwake('window')
    now.mockReturnValue(2000)
    const both = Promise.all([engine.tick(2000), Promise.resolve(tick!())])
    await both
    await flush()
    expect(frames).toBe(3)
  })

  it('drive() runs a frame visible or hidden, never overlapping, and not while stopped', async () => {
    engine.start()
    await engine.drive(1000) // visible: a headset stops the page's rAF without hiding it
    expect(frames).toBe(1)
    hide(true)
    await engine.drive(1020)
    expect(frames).toBe(2)
    let release: () => void = () => {}
    engine.registerExecutor('count', () => {
      frames++
      return new Promise((r) => (release = () => r(new Map())))
    })
    const slow = engine.drive(1040)
    await engine.drive(1060) // the frame before is still running
    release()
    await slow
    expect(frames).toBe(3)
    engine.stop()
    await engine.drive(2000)
    expect(frames).toBe(3)
  })

  it('drive() keeps to 60 frames a second when uncapped: a headset calls it at 90 or 120 Hz', async () => {
    engine.start()
    for (let i = 0; i < 12; i++) await engine.drive(1000 + i * (1000 / 120)) // 0.1 s at 120 Hz
    expect(frames).toBe(6)
  })

  it('stop and pause end hidden driving; holds survive for the next run', () => {
    engine.keepAwake('window')
    engine.start()
    hide(true)
    expect(tick).not.toBeNull()
    engine.stop()
    expect(tick).toBeNull()
    expect(engine.getKeepAwakeReasons()).toEqual(['window'])

    engine.start() // still hidden: takes the hidden path at once
    expect(tick).not.toBeNull()
    engine.pause()
    expect(tick).toBeNull()
  })
})
