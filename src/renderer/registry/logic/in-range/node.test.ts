import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/logic/in-range'
import { runNode } from '../../../../../tests/helpers/testNode'

const inside = async (value: unknown, controls: Record<string, unknown> = {}) =>
  (await runNode(spec, { inputs: { value }, controls: { min: 0, max: 1, inclusive: true, ...controls } })).get('result')

describe('in-range (In Range)', () => {
  it('counts the bounds unless told not to', async () => {
    expect([await inside(0.5), await inside(0), await inside(1), await inside(1.01)]).toEqual([1, 1, 1, 0])
    expect([await inside(0, { inclusive: false }), await inside(1, { inclusive: false }), await inside(0.5, { inclusive: false })]).toEqual([0, 0, 1])
  })

  it('takes Min and Max the wrong way round', async () => {
    expect(await inside(5, { min: 10, max: 0 })).toBe(1)
  })

  it("what isn't a number is in no range", async () => {
    expect(await inside(NaN)).toBe(0)
  })
})
