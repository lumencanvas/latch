import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/debounce'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

/** A value every 100 ms, with a 300 ms delay. */
const settle = (values: unknown[], id: string) =>
  runFrames(spec, values.map((value, i) => ({ inputs: { value }, controls: { delay: 300 }, totalTime: i / 10 })), id)

describe('debounce (Debounce)', () => {
  it('passes a value on once it has kept still', async () => {
    const out = await settle([1, 1, 1, 1, 1], 'd1')
    expect(out.map((o) => o.get('result'))).toEqual([undefined, undefined, undefined, 1, 1])
    expect(out.map((o) => o.get('pending'))).toEqual([1, 1, 1, 0, 0])
  })

  it('every change starts the wait again, and the last settled value stays meanwhile', async () => {
    const out = await settle([1, 1, 1, 1, 2, 3, 3, 3, 3], 'd2')
    expect(out.map((o) => o.get('result'))).toEqual([undefined, undefined, undefined, 1, 1, 1, 1, 1, 3])
  })
})
