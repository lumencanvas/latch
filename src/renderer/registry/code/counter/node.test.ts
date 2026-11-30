import { describe, it, expect, beforeEach } from 'vitest'
import spec from './node'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

/** Pulses Increment on alternate frames (it fires on the rising edge). */
const pulses = (steps: number[], controls: Record<string, unknown> = {}) =>
  steps.flatMap((step) => [{ inputs: { increment: true, step }, controls }, { inputs: { increment: false, step }, controls }])

describe('counter (Counter) wired step', () => {
  it('adds the wired Step on each Increment, like an accumulator', async () => {
    const out = await runFrames(spec, pulses([2.5, 10, -4], { min: 0, max: 100 }), 'c1') // starts at Min
    expect(out.at(-1)!.get('count')).toBe(8.5)
  })

  it('a negative step stops at Min, or wraps to Max', async () => {
    const stop = await runFrames(spec, pulses([-3, -3], { min: 0, max: 10 }), 'c2')
    expect(stop.at(-1)!.get('count')).toBe(0)
    const wrap = await runFrames(spec, pulses([-3], { min: 0, max: 10, wrap: true }), 'c3')
    expect(wrap.at(-1)!.get('count')).toBe(10)
  })

  it('uses the Step control when nothing is wired', async () => {
    const out = await runFrames(spec, [{ inputs: { increment: true }, controls: { step: 5 } }], 'c4')
    expect(out[0].get('count')).toBe(5)
  })
})
