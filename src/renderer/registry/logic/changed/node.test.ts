import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/logic/changed'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

const changes = async (values: unknown[], threshold?: number, id = 'ch') =>
  (await runFrames(spec, values.map((value) => ({ inputs: { value }, controls: threshold === undefined ? {} : { threshold } })), id)).map((o) => o.get('changed'))

describe('changed (Changed)', () => {
  it('reports any change by default', async () => {
    expect(await changes([1, 1, 2, 2, 'a'], undefined, 'c1')).toEqual([1, 0, 1, 0, 1])
  })

  it('By at least ignores jitter but catches a slow drift', async () => {
    expect(await changes([0.5, 0.52, 0.48, 0.51, 0.6], 0.05, 'c2')).toEqual([1, 0, 0, 0, 1])
    // 0.02 a frame: no single step reaches 0.05, but the third does from the last value passed on.
    expect(await changes([0, 0.02, 0.04, 0.06, 0.08], 0.05, 'c3')).toEqual([1, 0, 0, 1, 0])
  })

  it('passes the value through only when it counts as changed', async () => {
    const out = await runFrames(spec, [{ inputs: { value: 1 }, controls: { threshold: 1 } }, { inputs: { value: 1.5 }, controls: { threshold: 1 } }, { inputs: { value: 2 }, controls: { threshold: 1 } }], 'c4')
    expect(out.map((o) => o.get('result'))).toEqual([1, undefined, 2])
  })
})
