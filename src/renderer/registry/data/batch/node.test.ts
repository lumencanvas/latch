import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/batch'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

const sent = (outs: Array<Map<string, unknown>>) => outs.filter((o) => o.get('done')).map((o) => o.get('batch'))

describe('batch (Batch)', () => {
  it('sends every N items', async () => {
    expect(sent(await runFrames(spec, [1, 2, 3, 4, 5].map((item) => ({ inputs: { item }, controls: { size: 2 } })), 'b1'))).toEqual([[1, 2], [3, 4]])
  })

  it('slides a window with Overlap', async () => {
    expect(sent(await runFrames(spec, [1, 2, 3, 4].map((item) => ({ inputs: { item }, controls: { size: 3, overlap: 2 } })), 'b2'))).toEqual([[1, 2, 3], [2, 3, 4]])
  })

  it('sends whatever arrived on a time limit, and on Send now', async () => {
    const frames = [
      { inputs: { item: 'a' }, totalTime: 0 }, { inputs: { item: 'b' }, totalTime: 0.2 },
      { inputs: { item: 'b' }, totalTime: 0.5 }, { inputs: { item: 'b' }, totalTime: 0.6 },
      { inputs: { item: 'c', flush: 1 }, totalTime: 0.7 },
    ].map((f) => ({ ...f, controls: { size: 0, interval: 500 } }))
    expect(sent(await runFrames(spec, frames, 'b3'))).toEqual([['a', 'b'], ['c']])
  })
})
