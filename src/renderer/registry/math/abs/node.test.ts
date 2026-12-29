import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/math/abs'
import { runNode } from '../../../../../tests/helpers/testNode'

const abs = async (value: unknown) => (await runNode(spec, { inputs: { value } })).get('result')

describe('abs (Abs)', () => {
  it('drops the sign', async () => {
    expect([await abs(-3.5), await abs(2), await abs(-0)]).toEqual([3.5, 2, 0])
  })

  it('reads numeric text, and gives 0 for nothing or nonsense', async () => {
    expect([await abs('-4'), await abs(undefined), await abs('abc'), await abs(NaN)]).toEqual([
      4, 0, 0, 0,
    ])
  })
})
