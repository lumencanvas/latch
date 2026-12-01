import { describe, it, expect } from 'vitest'
import { ScheduleWake, WAKE_AFTER_MS, WAKE_LEAD_MS, __setWakeDepsForTest, describeNext, nextTime, parseTimes, type WakeDeps } from '@/services/time/schedule'
import { sunEventAt } from '@/services/time/sun'

// Local times (the computer's zone), as the node uses them. 2026-12-01 is a Tuesday.
const at = (d: number, h: number, m = 0, s = 0) => new Date(2026, 11, d, h, m, s)

describe('schedule times', () => {
  it('reads times people type', () => {
    expect(parseTimes('18:30, 09:00, 9:00')).toEqual({ times: [9 * 3600, 18.5 * 3600], error: '' })
    expect(parseTimes('6:30 pm; 12 am\n12pm').times).toEqual([0, 12 * 3600, 18.5 * 3600])
    expect(parseTimes('7:05:30').times).toEqual([7 * 3600 + 5 * 60 + 30])
    expect(parseTimes('25:00').error).toBe('"25:00" isn\'t a time: write it like 18:30 or 6:30 pm')
    expect(parseTimes('13 pm').error).not.toBe('')
    expect(parseTimes(' , ').error).toBe('type a time, like 18:30')
  })

  it('finds the next time, today or on a later day, on the chosen days', () => {
    const daily = { mode: 'time' as const, times: [9 * 3600, 18.5 * 3600], days: 'every' as const }
    expect(nextTime(daily, at(1, 10))).toEqual(at(1, 18, 30))
    expect(nextTime(daily, at(1, 18, 30))).toEqual(at(2, 9)) // strictly after
    expect(nextTime({ ...daily, days: 'weekdays' }, at(4, 19))).toEqual(at(7, 9)) // Friday evening → Monday
    expect(nextTime({ ...daily, days: 'weekends' }, at(1, 10))).toEqual(at(5, 9)) // Tuesday → Saturday
  })

  it('fires at sunrise or sunset shifted by minutes, and looks past polar night', () => {
    const phoenix = { latitude: 33.45, longitude: -112.07 }
    const sunset = sunEventAt(at(1, 12), phoenix.latitude, phoenix.longitude, 'sunset')!
    const spec = { mode: 'sun' as const, event: 'sunset' as const, offsetMin: -30, ...phoenix, days: 'every' as const }
    expect(nextTime(spec, at(1, 0))!.getTime()).toBe(Math.round((sunset.getTime() - 30 * 60_000) / 60_000) * 60_000)
    const arctic = nextTime({ ...spec, offsetMin: 0, latitude: 80, longitude: 15 }, at(1, 12))!
    expect(arctic.getTime()).toBeGreaterThan(at(1, 12).getTime() + 30 * 86_400_000) // the sun's back in February
  })

  it('applies Days to the day it fires when an offset crosses midnight', () => {
    // A place on this zone's meridian, so the local sunset is near 17:00 wherever the test runs.
    const here = { latitude: 33.45, longitude: -new Date(2026, 11, 1).getTimezoneOffset() / 4 }
    const fireAt = (d: number) => Math.round((sunEventAt(at(d, 12), here.latitude, here.longitude, 'sunset')!.getTime() + 480 * 60_000) / 60_000) * 60_000
    expect(new Date(fireAt(4)).getDate()).toBe(5) // Friday's sunset + 8 h fires early Saturday
    const spec = { mode: 'sun' as const, event: 'sunset' as const, offsetMin: 480, ...here, days: 'weekends' as const }
    expect(nextTime(spec, at(1, 12))!.getTime()).toBe(fireAt(4)) // Saturday, so it counts as a weekend
    expect(nextTime({ ...spec, days: 'weekdays' }, at(5, 12))!.getTime()).toBe(fireAt(6)) // Sun's fires Monday
    // Shortly after midnight, yesterday's sunset + 8 h is still to come today.
    expect(nextTime({ ...spec, days: 'every' }, at(2, 0, 5))!.getTime()).toBe(fireAt(1))
  })

  it('runs cron patterns, and says what is wrong with a bad one', () => {
    expect(nextTime({ mode: 'cron', pattern: '30 18 * * 1-5' }, at(1, 18, 29))).toEqual(at(1, 18, 30))
    expect(nextTime({ mode: 'cron', pattern: '*/10 * * * * *' }, at(1, 18, 29, 3))).toEqual(at(1, 18, 29, 10))
    expect(() => nextTime({ mode: 'cron', pattern: 'every day' }, at(1, 0))).toThrow(/^couldn't read the cron pattern/)
  })

  it('says when next in words', () => {
    const now = at(1, 10)
    expect(describeNext(at(1, 18, 42), now)).toBe('today 18:42')
    expect(describeNext(at(2, 7, 13), now)).toBe('tomorrow 07:13')
    expect(describeNext(at(5, 9), now)).toBe('Sat 09:00')
    expect(describeNext(at(12, 9, 0, 30), now)).toBe('12 Dec 09:00:30')
    expect(describeNext(new Date(2027, 0, 3, 9), now)).toBe('3 Jan 2027 09:00')
  })
})

describe('keeping the engine awake around a fire time', () => {
  function fakeDeps() {
    let now = 0
    const timers: Array<{ at: number; fn: () => void; live: boolean }> = []
    const log: string[] = []
    const deps: WakeDeps = {
      now: () => now,
      setTimeout: (fn, ms) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return t },
      clearTimeout: (h) => { (h as { live: boolean }).live = false },
      keepAwake: async () => { log.push('hold'); return () => log.push('release') },
    }
    const advance = async (ms: number) => {
      now += ms
      for (const t of timers) if (t.live && t.at <= now) { t.live = false; t.fn() }
      await new Promise((r) => setTimeout(r, 0))
    }
    return { deps, log, advance }
  }

  it('holds only from shortly before the time until just after it fires', async () => {
    const f = fakeDeps()
    __setWakeDepsForTest(f.deps)
    const wake = new ScheduleWake()
    __setWakeDepsForTest(null)
    wake.arm(10 * 60_000)
    await f.advance(10 * 60_000 - WAKE_LEAD_MS - 1)
    expect(f.log).toEqual([])
    await f.advance(1)
    expect([f.log, wake.holding]).toEqual([['hold'], true])
    wake.arm(10 * 60_000) // same time: nothing changes
    wake.fired()
    expect(f.log).toEqual(['hold'])
    await f.advance(WAKE_AFTER_MS)
    expect(f.log).toEqual(['hold', 'release'])
  })

  it('waits in steps for far-off times, and lets go when disarmed', async () => {
    const f = fakeDeps()
    __setWakeDepsForTest(f.deps)
    const wake = new ScheduleWake()
    __setWakeDepsForTest(null)
    wake.arm(40 * 86_400_000) // past setTimeout's ~24.8-day limit
    for (let d = 0; d < 39; d++) await f.advance(86_400_000)
    expect(f.log).toEqual([])
    await f.advance(86_400_000 - WAKE_LEAD_MS)
    expect(f.log).toEqual(['hold'])
    wake.disarm()
    expect(f.log).toEqual(['hold', 'release'])
  })

  it('lets a hold go at once if the time changed while it was being taken', async () => {
    const f = fakeDeps()
    let resolve!: (r: () => void) => void
    f.deps.keepAwake = () => new Promise((r) => { resolve = r })
    __setWakeDepsForTest(f.deps)
    const wake = new ScheduleWake()
    __setWakeDepsForTest(null)
    wake.arm(1000) // within the lead: holds now
    wake.arm(null)
    const released: string[] = []
    resolve(() => released.push('released'))
    await new Promise((r) => setTimeout(r, 0))
    expect([released, wake.holding]).toEqual([['released'], false])
  })
})
