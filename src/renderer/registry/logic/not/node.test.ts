import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/logic/not'
import { runNode } from '../../../../../tests/helpers/testNode'

const not = async (value: unknown) => (await runNode(spec, { inputs: { value } })).get('result')

describe('not (Not)', () => {
  it('flips a boolean, as 1 or 0', async () => {
    expect([await not(true), await not(false), await not(undefined)]).toEqual([0, 1, 1])
  })

  it('reads numbers and text the way the rest of the logic nodes do', async () => {
    expect([await not(1), await not(0), await not(0.5)]).toEqual([0, 1, 0])
    // text is true only as "true" or "1"
    expect([await not('false'), await not('0'), await not('true'), await not('yes')]).toEqual([
      1, 1, 0, 1,
    ])
  })
})
