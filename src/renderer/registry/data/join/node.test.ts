import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/join'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

describe('join (Join)', () => {
  it('collects N changing values into a list', async () => {
    const outs = await runFrames(spec, [1, 1, 2, 3, 4].map((item) => ({ inputs: { item }, controls: { count: 3 } })), 'j1')
    expect(outs[3].get('done')).toBe(1)
    expect(outs[3].get('array')).toEqual([1, 2, 3]) // the repeated 1 isn't a new item without Add
    expect(outs[4].get('collected')).toBe(1)
  })

  it('with Add wired counts repeats, and Finish outputs what is gathered', async () => {
    const outs = await runFrames(spec, [
      { inputs: { item: 'a', add: 1 } }, { inputs: { item: 'a', add: 0 } }, { inputs: { item: 'a', add: 1 } },
      { inputs: { item: 'b', add: 0, flush: 1 } },
    ], 'j2')
    expect(outs[3].get('array')).toEqual(['a', 'a'])
    const [r] = await runFrames(spec, [{ inputs: { item: 'c', add: 1, reset: 0 } }], 'j2')
    expect(r.get('collected')).toBe(1)
    const [cleared] = await runFrames(spec, [{ inputs: { item: 'c', add: 0, reset: 1 } }], 'j2')
    expect(cleared.get('collected')).toBe(0)
  })
})
