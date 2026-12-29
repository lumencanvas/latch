import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ running: true }))
vi.mock('@/stores/runtime', () => ({ useRuntimeStore: () => ({ isRunning: h.running }) }))

import spec from '@latch/engine-ts/nodes/timing/schedule'
import { TRIGGER } from '@/engine/trigger'
import { __setWakeDepsForTest } from '@/services/time/schedule'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the runtime store Fire now reads (an editor button the native engine has no
// counterpart for) and the wake's timers: the stories in node.vectors.ts, and Schedule in
// services.test.ts's zones, are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const holds: string[] = []
const at = (d: number, hh: number, m = 0, s = 0) => new Date(2026, 11, d, hh, m, s) // Tue 1 Dec 2026, local
const frame = async (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  (await runFrames(spec, [{ controls, inputs }], 's1')).at(-1)!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  resetNodeState()
  holds.length = 0
  h.running = true
  __setWakeDepsForTest({
    now: () => Date.now(),
    setTimeout: () => null,
    clearTimeout: () => {},
    keepAwake: async () => { holds.push('hold'); return () => holds.push('release') },
  })
})
afterEach(() => { vi.useRealTimers(); __setWakeDepsForTest(null); resetNodeState() })

describe('schedule (Schedule)', () => {
  it('fires once at each time and says when it fires next', async () => {
    vi.setSystemTime(at(1, 8, 59, 59))
    let out = await frame()
    expect([out.get('trigger'), out.get('next'), out.get('nextIn')]).toEqual([0, 'today 09:00', 1])
    vi.setSystemTime(at(1, 9, 0, 0))
    out = await frame()
    expect([out.get('trigger'), out.get('next')]).toEqual([TRIGGER, 'tomorrow 09:00'])
    out = await frame()
    expect(out.get('trigger')).toBe(0) // once
  })

  it("doesn't make up times passed while the flow was stopped", async () => {
    vi.setSystemTime(at(1, 8))
    await frame()
    resetNodeState() // Stop
    vi.setSystemTime(at(1, 12))
    const out = await frame() // Play again after 09:00
    expect([out.get('trigger'), out.get('next')]).toEqual([0, 'tomorrow 09:00'])
  })

  it('keeps the engine awake only near the time', async () => {
    vi.setSystemTime(at(1, 8))
    await frame()
    await Promise.resolve()
    expect(holds).toEqual([]) // an hour away: the timer (faked here) takes it later
    vi.setSystemTime(at(1, 8, 59, 30))
    resetNodeState()
    await frame()
    await new Promise((r) => setTimeout(r, 0))
    expect(holds).toEqual(['hold']) // 30 s away
    resetNodeState() // Stop lets go
    expect(holds).toEqual(['hold', 'release'])
  })

  it('shows what is wrong, and can be turned off', async () => {
    vi.setSystemTime(at(1, 8))
    let out = await frame({ times: '9.30' })
    expect(out.get('_error')).toBe('"9.30" isn\'t a time: write it like 18:30 or 6:30 pm')
    out = await frame({ mode: 'cron', cron: 'often' })
    expect(String(out.get('_error'))).toMatch(/^couldn't read the cron pattern/)
    out = await frame({ enabled: false })
    expect([out.get('next'), out.get('nextIn'), out.has('_error')]).toEqual(['off', -1, false])
    out = await frame({}, { enabled: false })
    expect(out.get('next')).toBe('off')
  })

  it('runs cron patterns and sun times', async () => {
    vi.setSystemTime(at(1, 10, 7))
    let out = await frame({ mode: 'cron', cron: '*/15 * * * *' })
    expect(out.get('next')).toBe('today 10:15')
    out = await frame({ mode: 'sun', event: 'sunset', offset: -30 }, { latitude: 33.45, longitude: -112.07 })
    expect(String(out.get('next'))).toMatch(/^today \d\d:\d\d$/)
  })

  it('fires straight away from Fire now while playing', async () => {
    vi.setSystemTime(at(1, 8))
    await frame()
    expect(await spec.actions!.fire('s1')).toBe('Fired')
    expect((await frame()).get('trigger')).toBe(TRIGGER)
    expect((await frame()).get('trigger')).toBe(0)
    h.running = false
    expect(await spec.actions!.fire('s1')).toMatch(/^Press Play first/)
    expect((await frame()).get('trigger')).toBe(0)
  })
})
