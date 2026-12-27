import { describe, it, expect, vi, beforeEach } from 'vitest'
import { watchKiosk, findKioskFlow, isKioskRunning, type KioskState } from '@/services/kiosk'

/** Kiosk mode, the page's half: find and play the flow, show its output alone, beat while it runs. */
const FLOWS = [
  { id: 'f1', name: 'Lobby wall', nodes: [{ id: 'n1', data: { nodeType: 'lfo' } }, { id: 'out', data: { nodeType: 'main-output' } }] },
  { id: 'f2', name: 'Sub', isSubflow: true, nodes: [] },
]
function setup(initial: KioskState) {
  let listener: ((s: KioskState) => void) | null = null
  let tick: () => void = () => {}
  let frames = 0
  const api = {
    get: async () => initial,
    alive: vi.fn(async () => {}),
    show: vi.fn(async () => {}),
    problem: vi.fn(async () => {}),
    onChange: (cb: (s: KioskState) => void) => { listener = cb; return () => { listener = null } },
  }
  const deps = {
    api,
    flows: () => FLOWS,
    open: vi.fn(),
    play: vi.fn(async () => {}),
    request: vi.fn(async (flowId: string) => ({ flowId, name: 'n', flow: '{}', connections: '[]' })),
    frameCount: () => frames,
    perform: vi.fn(),
    leave: vi.fn(),
    every: (fn: () => void) => { tick = fn; return () => { tick = () => {} } },
  }
  const stop = watchKiosk(deps)
  return { api, deps, stop, push: (s: KioskState) => listener?.(s), beat: () => tick(), frame: () => { frames++ } }
}
const flush = () => new Promise((r) => setTimeout(r, 0))
const on = (flow: string, native = false): KioskState => ({ active: true, flow, native, gaveUp: null })

describe('kiosk mode in the page', () => {
  beforeEach(() => sessionStorage.clear())

  it('finds the flow by id or by name (any case), never a subflow', () => {
    expect(findKioskFlow(FLOWS, 'f1')?.id).toBe('f1')
    expect(findKioskFlow(FLOWS, ' lobby WALL ')?.id).toBe('f1')
    expect(findKioskFlow(FLOWS, 'Sub')).toBeNull()
  })

  it('opens and plays the flow, shows its Main Output, and beats only while frames advance', async () => {
    const k = setup(on('Lobby wall'))
    await flush()
    expect(k.deps.open).toHaveBeenCalledWith('f1')
    expect(k.deps.play).toHaveBeenCalled()
    expect(k.deps.perform).toHaveBeenCalledWith('out')
    expect(isKioskRunning()).toBe(true)
    k.beat()
    expect(k.api.alive).not.toHaveBeenCalled() // no frame yet: a stalled engine sends nothing
    k.frame()
    k.beat()
    expect(k.api.alive).toHaveBeenCalledTimes(1)
    k.stop()
  })

  it('natively, hands the flow over and plays nothing itself; the editor comes back after', async () => {
    const k = setup(on('Lobby wall', true))
    await flush()
    expect(k.api.show).toHaveBeenCalledWith({ flowId: 'f1', name: 'n', flow: '{}', connections: '[]' })
    expect(k.deps.play).not.toHaveBeenCalled()
    expect(k.deps.open).not.toHaveBeenCalled()
    expect(isKioskRunning()).toBe(false)
    k.push({ active: false, flow: 'f1', native: false, gaveUp: null })
    expect(k.deps.leave).toHaveBeenCalledWith(null)
    k.stop()
  })

  it('natively, a flow with no Main Output ends kiosk mode with what to do', async () => {
    FLOWS.push({ id: 'f3', name: 'Panel only', nodes: [{ id: 'n', data: { nodeType: 'lfo' } }] })
    const k = setup(on('f3', true))
    await flush()
    FLOWS.pop()
    expect(k.api.problem).toHaveBeenCalledWith(expect.stringMatching(/has none. Turn off Play It Natively/))
    k.stop()
  })

  it("a flow that isn't there ends kiosk mode with a message", async () => {
    const k = setup(on('Gone'))
    await flush()
    expect(k.api.problem).toHaveBeenCalledWith(expect.stringMatching(/no flow called "Gone"/))
    expect(k.deps.play).not.toHaveBeenCalled()
    k.stop()
  })

  it('when main ends it (the chord, or it gave up), the editor comes back and says why once', async () => {
    const k = setup(on('f1'))
    await flush()
    k.push({ active: false, flow: 'f1', native: false, gaveUp: 'Kiosk mode stopped: the page stopped (oom), 5 restarts in ten minutes.' })
    expect(k.deps.leave).toHaveBeenCalledWith(expect.stringMatching(/5 restarts/))
    expect(isKioskRunning()).toBe(false)
    k.push({ active: false, flow: 'f1', native: false, gaveUp: 'Kiosk mode stopped: the page stopped (oom), 5 restarts in ten minutes.' })
    expect(k.deps.leave).toHaveBeenCalledTimes(1)
    k.frame()
    k.beat()
    expect(k.api.alive).not.toHaveBeenCalled()
    k.stop()
  })

  it('after a reload into the editor (main gave up), the reason is shown', async () => {
    const k = setup({ active: false, flow: null, gaveUp: 'Kiosk mode stopped: no frame for ten seconds, 5 restarts in ten minutes.' })
    await flush()
    expect(k.deps.leave).toHaveBeenCalledWith(expect.stringMatching(/no frame/))
    k.stop()
  })

  it('reloads after that say it no more (main keeps the reason for Settings)', async () => {
    const gaveUp = 'Kiosk mode stopped: no frame for ten seconds, 5 restarts in ten minutes.'
    setup({ active: false, flow: null, gaveUp }).stop()
    await flush()
    const again = setup({ active: false, flow: null, gaveUp })
    await flush()
    expect(again.deps.leave).not.toHaveBeenCalled()
    again.stop()
  })
})
