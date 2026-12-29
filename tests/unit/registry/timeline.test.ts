/** Timeline (parity plan 8.2): curves over time, played, looped, scrubbed. */
import { describe, it, expect, beforeEach } from 'vitest'
import { makeContext } from '../_helpers/executionContext'
import timeline from '@latch/engine-ts/nodes/timing/timeline'
import { TRIGGER } from '@/engine/trigger'
import { resetNodeState } from '../../helpers/testNode'

const step = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}, dt = 0.5) =>
  timeline.executor(makeContext(inputs, { duration: 4, ...controls }, { nodeId: 'tl', deltaTime: dt })) as Map<string, unknown>

beforeEach(() => resetNodeState())

describe('Timeline', () => {
  it('plays its tracks along their curves, scaled to each range', () => {
    step({}, {}, 0) // starts at 0
    const o = step({ min2: 10, max2: 20 }, {}, 1) // 1 s of 4: a quarter
    expect(o.get('progress')).toBeCloseTo(0.25)
    expect(o.get('track1')).toBeCloseTo(0.25) // a straight ramp
    expect(o.get('track2')).toBeCloseTo(15) // half way up the rise to the middle
    // A track past Tracks is hidden but still played, so a wire left on it keeps getting values.
    expect(o.get('track3')).toBeCloseTo(0.75) // falling from 1 to 0
    const ports = Object.fromEntries(timeline.definition.outputs.map((p) => [p.id, p.when]))
    expect(ports.track1).toBeUndefined()
    expect(ports.track3).toEqual({ tracks: { in: ['3', '4'] } }) // shown with the controls
  })

  it('backwards, Restart and Play start from the end', () => {
    step({ speed: -1, loop: false }, {}, 0)
    let o = step({ speed: -1, loop: false }, { restart: TRIGGER }, 1)
    expect([o.get('time'), o.get('playing')]).toEqual([3, true])
    o = step({ speed: -1, loop: false }, {}, 5) // past the start: ended
    expect([o.get('time'), o.get('playing'), o.get('end')]).toEqual([0, false, TRIGGER])
    o = step({ speed: -1, loop: false }, { play: TRIGGER }, 1)
    expect([o.get('time'), o.get('playing')]).toEqual([3, true])
  })

  it('a shorter Length while paused moves the playhead to the new end', () => {
    step({}, {}, 0)
    step({}, {}, 3)
    step({}, { stop: TRIGGER }, 0)
    const o = step({ duration: 2 }, {}, 1)
    expect([o.get('time'), o.get('progress')]).toEqual([2, 1])
  })

  it('loops with End at the wrap; without Loop it stops at the end, and Play starts it again', () => {
    step({}, {}, 0)
    step({}, {}, 3.5)
    let o = step({}, {}, 1) // 4.5 s: round again
    expect(o.get('end')).toBe(TRIGGER)
    expect(o.get('time')).toBeCloseTo(0.5)
    resetNodeState()
    step({ loop: false }, {}, 0)
    o = step({ loop: false }, {}, 5)
    expect([o.get('time'), o.get('playing'), o.get('end')]).toEqual([4, false, TRIGGER])
    o = step({ loop: false }, { play: TRIGGER }, 1)
    expect([o.get('time'), o.get('playing')]).toEqual([1, true])
  })

  it('Stop pauses, Restart goes back to the start, Time scrubs, Speed -1 runs backwards', () => {
    step({}, {}, 0)
    step({}, {}, 1)
    let o = step({}, { stop: TRIGGER }, 1)
    expect(o.get('time')).toBeCloseTo(1)
    expect(step({}, {}, 1).get('time')).toBeCloseTo(1) // still paused
    o = step({}, { restart: TRIGGER }, 0.5)
    expect([o.get('time'), o.get('playing')]).toEqual([0.5, true])
    expect(step({}, { time: 3 }, 0.5).get('time')).toBe(3)
    expect(step({}, { time: 99 }, 0.5).get('time')).toBe(4)
    resetNodeState()
    step({ speed: -1 }, {}, 0)
    o = step({ speed: -1 }, {}, 1)
    expect(o.get('time')).toBeCloseTo(3) // backwards from the start wraps to the end
  })

  it("doesn't play on start with Play on start off", () => {
    step({ autoPlay: false }, {}, 0)
    expect(step({ autoPlay: false }, {}, 1).get('time')).toBe(0)
  })
})
