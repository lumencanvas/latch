import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/math/subtract'
import { runNode } from '../../../../../tests/helpers/testNode'

const sub = async (a: unknown, b: unknown) =>
  (await runNode(spec, { inputs: { a, b } })).get('result')

describe('subtract (Subtract)', () => {
  it('takes B from A', async () => {
    expect(await sub(10, 4)).toBe(6)
    expect(await sub(4, 10)).toBe(-6)
    expect(await sub(0.3, 0.1)).toBeCloseTo(0.2)
  })

  it('treats a missing side as 0, and never outputs Infinity or NaN', async () => {
    expect(await sub(5, undefined)).toBe(5)
    expect(await sub(undefined, 5)).toBe(-5)
    expect(await sub(Number.MAX_VALUE, -Number.MAX_VALUE)).toBe(0) // overflows to Infinity
    expect(await sub('7', '2')).toBe(5)
  })
})
