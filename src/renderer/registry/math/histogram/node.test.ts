import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/math/histogram'
import random from '@latch/engine-ts/nodes/math/random'
import { binOf } from '@latch/engine-ts/nodes/math/histogram/logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

const feed = (values: number[], controls: Record<string, unknown> = {}) => values.map((value) => ({ inputs: { value }, controls }))

describe('histogram (Histogram)', () => {
  it('counts values into even slices, clamping strays to the end bins', async () => {
    const out = await runFrames(spec, feed([0.05, 0.15, 0.16, 0.95, 2, -1], { bins: 4 }), 'h1')
    const last = out.at(-1)!
    expect(last.get('counts')).toEqual([4, 0, 0, 2])
    expect(last.get('total')).toBe(6)
    expect(last.get('mostCommon')).toBeCloseTo(0.125)
  })

  it('whole numbers get a bin each, and Window forgets old values', async () => {
    const whole = await runFrames(spec, feed([60, 62, 62, 64], { mode: 'whole', min: 60, max: 64 }), 'h2')
    expect(whole.at(-1)!.get('counts')).toEqual([1, 0, 2, 0, 1])
    expect(whole.at(-1)!.get('mostCommon')).toBe(62)
    const windowed = await runFrames(spec, feed([0, 0, 0, 1, 1], { mode: 'whole', min: 0, max: 1, window: 3 }), 'h3')
    expect(windowed.at(-1)!.get('counts')).toEqual([1, 2])
  })

  it('samples on trigger only when asked, and Reset starts over', async () => {
    const c = { mode: 'whole', min: 0, max: 2, sample: 'on-trigger' }
    const out = await runFrames(spec, [
      { inputs: { value: 1, trigger: 1 }, controls: c },
      { inputs: { value: 1, trigger: 1 }, controls: c }, // held high: not a new trigger
      { inputs: { value: 2, trigger: 0 }, controls: c },
      { inputs: { value: 2, trigger: 1 }, controls: c },
      { inputs: { value: 0, reset: 1 }, controls: c },
    ], 'h4')
    expect(out[3].get('counts')).toEqual([0, 1, 1])
    expect(out[4].get('counts')).toEqual([0, 0, 0])
    expect(binOf(NaN, 'even', 0, 1, 4)).toBe(-1)
  })

  it('its counts drive Random\'s weights: the distribution is learned', async () => {
    const counts = [0, 9, 0, 1]
    const picks = await runFrames(random, Array.from({ length: 500 }, () => ({ inputs: { weights: counts }, controls: { kind: 'weighted' } })), 'h5')
    const ones = picks.filter((o) => o.get('index') === 1).length
    expect(picks.every((o) => [1, 3].includes(o.get('index') as number))).toBe(true)
    expect(ones / 500).toBeGreaterThan(0.84)
  })
})
