import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import spec, { rollsYes } from '@latch/engine-ts/nodes/logic/chance'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())
afterEach(() => {
  vi.restoreAllMocks()
})

const pulses = (n: number, controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  Array.from({ length: n * 2 }, (_, i) => ({ inputs: { trigger: i % 2 === 0 ? 1 : 0, ...inputs }, controls }))

describe('chance (Chance)', () => {
  it('fires exactly one of Yes or No per trigger, and nothing between', async () => {
    const out = await runFrames(spec, pulses(50), 'c1')
    for (let i = 0; i < out.length; i++) {
      const fired = (out[i].get('yes') as number) + (out[i].get('no') as number)
      expect(fired).toBe(i % 2 === 0 ? 1 : 0)
    }
  })

  it('comes up Yes about as often as the probability says', async () => {
    const out = await runFrames(spec, pulses(2000, { probability: 0.25 }), 'c2')
    const yes = out.filter((o) => o.get('yes') === 1).length / 2000
    expect(yes).toBeGreaterThan(0.21)
    expect(yes).toBeLessThan(0.29)
  })

  it('0 never and 1 always, from a wired probability too', async () => {
    expect((await runFrames(spec, pulses(20, {}, { probability: 0 }), 'c3')).some((o) => o.get('yes') === 1)).toBe(false)
    expect((await runFrames(spec, pulses(20, {}, { probability: 1 }), 'c4')).every((o, i) => i % 2 === 1 || o.get('yes') === 1)).toBe(true)
    expect(rollsYes(0.5, NaN)).toBe(false)
  })
})
