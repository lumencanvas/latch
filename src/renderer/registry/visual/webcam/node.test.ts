import { describe, it, expect, beforeEach, vi } from 'vitest'

const cam = vi.hoisted(() => ({ capturing: false, start: vi.fn(), stop: vi.fn() }))
vi.mock('@/services/visual/WebcamCapture', () => ({
  webcamCapture: {
    get isCapturing() { return cam.capturing },
    start: cam.start.mockImplementation(async () => { cam.capturing = true }),
    stop: cam.stop.mockImplementation(() => { cam.capturing = false }),
    getVideo: () => ({ videoWidth: 640, videoHeight: 480 }),
  },
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({ createTexture: () => ({ dispose: () => {} }), updateTexture: () => {} }),
}))

import spec, { webcamUseState } from '@latch/engine-ts/nodes/visual/webcam'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its camera and renderer are mocks standing in for nothing the native side has: the vectors
// come from node.vectors.ts, on the recorders' scripted camera.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => {
  resetNodeState()
  cam.capturing = false
  cam.start.mockClear()
  cam.stop.mockClear()
})

describe('webcam (Webcam)', () => {
  it('turns the camera off when the flow stops', async () => {
    await runFrames(spec, [{}], 'w1')
    expect(cam.capturing).toBe(true)
    resetNodeState()
    expect(cam.capturing).toBe(false)
  })

  it('keeps the camera on until the last Webcam node is gone', async () => {
    await runFrames(spec, [{}], 'w2')
    await runFrames(spec, [{}], 'w3')
    webcamUseState.delete('w2') // one node deleted
    expect(cam.capturing).toBe(true)
    webcamUseState.delete('w3')
    expect(cam.capturing).toBe(false)
  })

  it('lets go of the camera when the node is turned off', async () => {
    await runFrames(spec, [{}], 'w4')
    await runFrames(spec, [{ controls: { enabled: false } }], 'w4')
    expect(cam.capturing).toBe(false)
  })
})
