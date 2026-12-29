import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/logic/edge'
import { TRIGGER } from '@/engine/trigger'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())
const feed = (values: unknown[], controls: Record<string, unknown> = {}) =>
  runFrames(spec, values.map((value) => ({ inputs: { value }, controls })), 'edge')
const fired = (out: Array<Map<string, unknown>>, port: string) => out.map((o) => (o.get(port) === TRIGGER ? 1 : 0))

describe('edge (Edge)', () => {
  it('fires on crossings, not while above; the first frame is never an edge', async () => {
    const out = await feed([0.9, 0.2, 0.6, 0.7, 0.4, 0.6])
    expect(fired(out, 'rising')).toEqual([0, 0, 1, 0, 0, 1])
    expect(fired(out, 'falling')).toEqual([0, 1, 0, 0, 1, 0])
    expect(fired(out, 'edge')).toEqual(fired(out, 'rising')) // Direction: rising
    expect(out.map((o) => o.get('high'))).toEqual([true, false, true, true, false, true])
  })

  it('Direction picks which crossings Edge fires on', async () => {
    expect(fired(await feed([0, 1, 0], { direction: 'falling' }), 'edge')).toEqual([0, 0, 1])
    expect(fired(await feed([0, 1, 0], { direction: 'both' }), 'edge').slice(1)).toEqual([1, 1])
  })

  it('hysteresis stops a value hovering at the threshold from firing again and again', async () => {
    const noisy = [0.4, 0.52, 0.48, 0.51, 0.47, 0.53, 0.3]
    expect(fired(await feed(noisy), 'rising')).toEqual([0, 1, 0, 1, 0, 1, 0])
    expect(fired(await feed(noisy, { hysteresis: 0.1 }), 'rising')).toEqual([0, 1, 0, 0, 0, 0, 0])
    expect(fired(await feed(noisy, { hysteresis: 0.1 }), 'falling')).toEqual([0, 0, 0, 0, 0, 0, 1])
  })

  it('takes true/false as 1/0, and a threshold input', async () => {
    expect(fired(await feed([false, true, true, false]), 'rising')).toEqual([0, 1, 0, 0])
    const out = await runFrames(spec, [{ inputs: { value: 5, threshold: 10 } }, { inputs: { value: 11, threshold: 10 } }], 'edge2')
    expect(fired(out, 'rising')).toEqual([0, 1])
  })
})
