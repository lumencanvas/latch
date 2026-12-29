import { describe, it, expect } from 'vitest'
import { ClockFollower, ClockSender, LOOKAHEAD_MS, PPQN } from '@latch/engine-ts/services/midi/clock'

describe('sending MIDI clock', () => {
  it('schedules 24 ticks a beat ahead of time, without repeats, at the BPM', () => {
    const c = new ClockSender()
    c.bpm = 120 // a tick every 60000 / (120 × 24) ≈ 20.83 ms
    expect(c.start(1000)).toEqual([{ bytes: [0xfa] }])
    const first = c.schedule(1000)
    expect(first.length).toBe(Math.ceil(LOOKAHEAD_MS / (60_000 / (120 * PPQN))))
    expect(first[0]).toEqual({ bytes: [0xf8], at: 1000 })
    expect(first[1].at).toBeCloseTo(1020.833, 2)
    const next = c.schedule(1016) // the next frame: only the new ones
    expect(next.length).toBeLessThanOrEqual(1)
    expect(next[0]?.at ?? Infinity).toBeGreaterThan(first.at(-1)!.at)
    expect(c.beatsReached(1000)).toBe(1) // the downbeat at Start
  })

  it('picks up again after a pause instead of sending a burst of late ticks', () => {
    const c = new ClockSender()
    c.start(0)
    c.schedule(0)
    const after = c.schedule(5000) // the page was paused for seconds
    expect(after[0].at).toBe(5000)
    expect(after.length).toBeLessThan(10)
    expect(c.stop()).toEqual([{ bytes: [0xfc] }])
    expect(c.schedule(5100)).toEqual([])
  })

  it('a restart waits for the ticks already queued, unless the port dropped them', () => {
    const c = new ClockSender()
    c.start(0)
    const queued = c.schedule(0)
    const last = queued.at(-1)!.at
    expect(last).toBeGreaterThan(100)
    // Start again (or Stop then Start) 10 ms later: the old ticks are still in the port.
    c.stop(10)
    expect(c.start(10)).toEqual([{ bytes: [0xfa], at: last }])
    expect(c.schedule(10)[0].at).toBe(last) // the new run's ticks follow its Start
    // A Stop right away must not overtake that Start.
    expect(c.stop(20)).toEqual([{ bytes: [0xfc], at: last }])
    // With the queue cleared, Start goes now.
    c.start(500)
    c.schedule(500)
    c.cleared()
    expect(c.start(510)).toEqual([{ bytes: [0xfa] }])
    expect(c.stop(520)).toEqual([{ bytes: [0xfc] }])
  })
})

describe('following MIDI clock', () => {
  it('measures the tempo and counts beats from Start', () => {
    const f = new ClockFollower()
    f.receive({ type: 'start' }, 0)
    const tick = 60_000 / (128 * PPQN)
    for (let i = 0; i < 48; i++) f.receive({ type: 'clock' }, i * tick)
    expect(f.bpm).toBeCloseTo(128, 0)
    expect([f.playing, f.ticks, f.starts]).toEqual([true, 48, 1])
    f.receive({ type: 'stop' }, 48 * tick)
    f.receive({ type: 'clock' }, 49 * tick)
    expect([f.playing, f.ticks, f.stops]).toEqual([false, 48, 1])
    f.receive({ type: 'songposition', beats: 16 }, 0) // bar 2 in sixteenths
    expect(f.ticks).toBe(96)
  })
})
