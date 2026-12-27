import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/throttle'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

/** A value every 100 ms, at most one every 300 ms. */
const slowed = async (values: unknown[], id: string) =>
  (await runFrames(spec, values.map((value, i) => ({ inputs: { value }, controls: { interval: 300 }, totalTime: i / 10 })), id)).map((o) => o.get('result'))

describe('throttle (Throttle)', () => {
  it('lets the first through at once, then one an interval, ending on the last', async () => {
    expect(await slowed([1, 2, 3, 4, 5, 5, 5, 5], 't1')).toEqual([1, 1, 1, 4, 4, 4, 5, 5])
  })

  it('a trigger lasting one frame gets through, and ends when it ends', async () => {
    expect(await slowed([0, 0, 0, 0, 1, 0, 0], 't2')).toEqual([0, 0, 0, 0, 1, 0, 0])
  })
})
