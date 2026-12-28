import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExecutionContext } from '@/engine/ExecutionEngine'

const detectPose = vi.hoisted(() => vi.fn(async () => ({ landmarks: [], worldLandmarks: [], segmentationMasks: [] })))
const pacesItself = vi.hoisted(() => vi.fn(() => false))
vi.mock('@/services/ai/MediaPipeService', () => ({ mediaPipeService: { detectPose, isLoading: () => false, pacesItself } }))

import { mediapipePoseExecutor, poseNodeStates } from '@latch/engine-ts/nodes/ai/mediapipe-pose'

const video = { currentTime: 0, readyState: 4, videoWidth: 640 }
const run = (time: number, maxPeople: number) =>
  mediapipePoseExecutor({
    nodeId: 'pose', inputs: new Map([['video', video]]), controls: new Map([['maxPeople', maxPeople]]), totalTime: time, deltaTime: 1 / 60, frameCount: 0,
  } as unknown as ExecutionContext)

describe('how often Pose looks', () => {
  beforeEach(() => { detectPose.mockClear(); poseNodeStates.delete('pose'); video.currentTime = 0 })

  it('looks for one person on every frame', async () => {
    for (let i = 0; i < 6; i++) await run(i / 60, 1)
    expect(detectPose).toHaveBeenCalledTimes(6)
  })

  it('looks for several at most 15 times a second, and only at a new camera frame', async () => {
    for (let i = 0; i < 60; i++) { video.currentTime = i / 30; await run(i / 60, 4) }
    expect(detectPose.mock.calls.length).toBeGreaterThan(8)
    expect(detectPose.mock.calls.length).toBeLessThanOrEqual(15)
    detectPose.mockClear()
    for (let i = 0; i < 60; i++) await run(2 + i / 60, 4) // the camera froze
    expect(detectPose.mock.calls.length).toBeLessThanOrEqual(1)
  })

  it('asks every frame of a service that keeps that pace itself', async () => {
    pacesItself.mockReturnValue(true)
    for (let i = 0; i < 6; i++) await run(i / 60, 4)
    expect(detectPose).toHaveBeenCalledTimes(6)
    pacesItself.mockReturnValue(false)
  })
})
