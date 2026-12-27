import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/logic/catch-errors'
import { errorFilter } from '@latch/engine-ts/nodes/logic/catch-errors/logic'
import { reportNodeError } from '@/engine/errorEvents'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

describe('error events + catch-errors (Catch Errors)', () => {
  it('fires once when an error appears or changes, and on clearing', async () => {
    await runFrames(spec, [{}], 'c1')
    for (let i = 0; i < 5; i++) reportNodeError('cam', 'no camera', { node: 'Webcam', type: 'webcam' }) // re-reported every frame
    const [a, b] = await runFrames(spec, [{}, {}], 'c1')
    expect([a.get('trigger'), a.get('message'), a.get('node'), a.get('active')]).toEqual([1, 'no camera', 'Webcam', 1])
    expect(b.get('trigger')).toBe(0)
    reportNodeError('cam', 'permission denied', { node: 'Webcam', type: 'webcam' })
    const [c] = await runFrames(spec, [{}], 'c1')
    expect([c.get('trigger'), c.get('message')]).toEqual([1, 'permission denied'])
    reportNodeError('cam', null, { node: 'Webcam', type: 'webcam' })
    const [d] = await runFrames(spec, [{}], 'c1')
    expect([d.get('cleared'), d.get('active'), d.get('trigger')]).toEqual([1, 0, 0])
  })

  it('watches chosen nodes by name, type or id, and catches errors raised before it first ran', async () => {
    // Same run, earlier in the first frame (another node ran first): still caught.
    reportNodeError('s1', 'bad shader', { node: 'Shader', type: 'shader' })
    reportNodeError('h1', 'offline', { node: 'Fetch', type: 'http-request' })
    const [o] = await runFrames(spec, [{ controls: { nodes: 'http-request' } }], 'c2')
    expect([o.get('active'), o.get('trigger'), o.get('node')]).toEqual([1, 1, 'Fetch'])
    reportNodeError('s1', 'still bad', { node: 'Shader', type: 'shader' })
    const [p] = await runFrames(spec, [{ controls: { nodes: 'http-request' } }], 'c2')
    expect(p.get('trigger')).toBe(0)
    expect([errorFilter('')({ nodeId: 'x', node: 'A', type: 't' }), errorFilter('webcam, X9')({ nodeId: 'x9', node: 'A', type: 't' })]).toEqual([true, true])
  })
})
