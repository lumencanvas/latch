import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import spec from '@latch/engine-ts/nodes/inputs/clock'
import { clockParts } from '@latch/engine-ts/nodes/inputs/clock/logic'
import { sunTimes } from '@/services/time/sun'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => {
  resetNodeState()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('clock logic', () => {
  it('splits a date into its parts, with the day phase', () => {
    const p = clockParts(new Date(2026, 10, 29, 18, 30, 0))
    expect(p).toMatchObject({ hour: 18, minute: 30, second: 0, weekday: 0, day: 29, month: 11, year: 2026 })
    expect(p.dayPhase).toBeCloseTo(18.5 / 24)
  })

  it('gives the length of the day, and no times in polar night', () => {
    // Times are in this computer's time zone, so compare the day length (mod 24), not the hours.
    const london = sunTimes(new Date(2026, 5, 21, 12), 51.5, -0.13)
    const dayLength = (london.sunset! - london.sunrise! + 24) % 24
    expect(dayLength).toBeGreaterThan(16) // midsummer in London: about 16.6 hours
    expect(dayLength).toBeLessThan(17)
    expect(sunTimes(new Date(2026, 11, 21, 12), 78, 15)).toEqual({ sunrise: null, sunset: null })
  })
})

describe('clock (Clock)', () => {
  it('outputs the time and fires each tick once when its unit changes', async () => {
    vi.setSystemTime(new Date(2026, 10, 29, 9, 59, 59, 900))
    const first = (await runFrames(spec, [{}], 'c1'))[0]
    vi.setSystemTime(new Date(2026, 10, 29, 10, 0, 0, 100))
    const second = (await runFrames(spec, [{}], 'c1'))[0]
    vi.setSystemTime(new Date(2026, 10, 29, 10, 0, 0, 500))
    const third = (await runFrames(spec, [{}], 'c1'))[0]

    expect(first.get('secondTick')).toBe(0) // nothing changed yet on the first frame
    expect(second.get('hour')).toBe(10)
    expect([second.get('secondTick'), second.get('minuteTick'), second.get('hourTick')]).toEqual([1, 1, 1])
    expect([third.get('secondTick'), third.get('minuteTick'), third.get('hourTick')]).toEqual([0, 0, 0])
  })

  it('reports sunrise and sunset only when turned on', async () => {
    vi.setSystemTime(new Date(2026, 5, 21, 12))
    const [off] = await runFrames(spec, [{}], 'c2')
    expect(off.get('sunrise')).toBe(-1)
    const [on] = await runFrames(spec, [{ controls: { sun: true, latitude: 51.5, longitude: -0.13 } }], 'c3')
    expect(on.get('sunrise') as number).toBeGreaterThanOrEqual(0)
    expect(on.get('sunset') as number).toBeGreaterThanOrEqual(0)
    expect(on.get('sunset')).not.toBe(on.get('sunrise'))
  })
})
