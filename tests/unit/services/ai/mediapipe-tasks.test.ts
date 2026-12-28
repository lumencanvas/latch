/** MediaPipe's tasks: what they're made from, what they answer, and that they're made in turn. */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/services/security/pinnedFetch', () => ({ pinnedBlobUrl: async () => 'blob:pinned', fetchPinned: async () => new Uint8Array(1) }))

import { extractHeadRotation } from '@/services/ai/MediaPipeService'
import { MediaPipeTasks, type MediaPipeScripts } from '@/services/ai/mediapipe/tasks'

const picture = {} as HTMLVideoElement
/** MediaPipe's scripts, as far as a test needs them: each class makes `task`. */
const scripts = (classes: Record<string, unknown>) => {
  const made = Object.fromEntries(Object.entries(classes).map(([name, task]) => [name, { createFromOptions: typeof task === 'function' ? task : async () => task }]))
  return { vision: async () => made, audio: async () => made } as unknown as MediaPipeScripts
}

beforeEach(() => vi.restoreAllMocks())

describe("MediaPipe's tasks", () => {
  it("pass on each face's matrix data, so its head rotation is real, not NaN", async () => {
    const data = [1, 0.015, -0.017, 0, -0.012, 0.982, 0.188, 0, 0.02, -0.188, 0.982, 0, 1.242, -4.3, -23.119, 1]
    const tasks = new MediaPipeTasks(
      scripts({
        FaceLandmarker: {
          detectForVideo: () => ({ faceLandmarks: [[{ x: 0.5, y: 0.5, z: 0 }]], faceBlendshapes: [], facialTransformationMatrixes: [{ rows: 4, columns: 4, data }] }),
        },
      }),
    )
    await tasks.load('face')
    const face = tasks.look('face', picture, 1000)
    expect(face!.transformationMatrixes).toHaveLength(1)
    expect(extractHeadRotation(face!.transformationMatrixes[0]).pitch).toBeCloseTo(10.84, 1)
  })

  it('classify audio at its own sample rate and report the first chunk with categories', async () => {
    const classify = vi.fn(() => [
      { classifications: [{ categories: [{ categoryName: 'Speech', score: 0.9, index: 0, displayName: '' }], headIndex: 0, headName: '' }], timestampMs: 0 },
      { classifications: [{ categories: [], headIndex: 0, headName: '' }], timestampMs: 975 },
    ])
    const tasks = new MediaPipeTasks(scripts({ AudioClassifier: { classify } }))
    await tasks.loadAudio()
    const samples = new Float32Array(16000)
    expect(tasks.classify(samples, 16000)).toEqual({ categories: [{ categoryName: 'Speech', score: 0.9 }], timestampMs: 0 })
    expect(classify).toHaveBeenCalledWith(samples, 16000)
  })

  it('answer nothing before they load, and after they close', async () => {
    const close = vi.fn()
    const tasks = new MediaPipeTasks(scripts({ HandLandmarker: { detectForVideo: () => ({ landmarks: [], worldLandmarks: [], handedness: [] }), close } }))
    expect(tasks.look('hand', picture, 1)).toBeNull()
    await tasks.load('hand')
    expect(tasks.look('hand', picture, 2)).not.toBeNull()
    tasks.close('hand')
    expect(close).toHaveBeenCalledOnce()
    expect(tasks.look('hand', picture, 3)).toBeNull()
  })

  it('keep their times rising, until they close', async () => {
    const detectForVideo = vi.fn((_: unknown, _at: number) => ({ landmarks: [], worldLandmarks: [], handedness: [] }))
    const tasks = new MediaPipeTasks(scripts({ HandLandmarker: { detectForVideo, close() {} } }))
    await tasks.load('hand')
    for (const at of [101, 100, 200]) tasks.look('hand', picture, at)
    tasks.close('hand')
    await tasks.load('hand')
    tasks.look('hand', picture, 5)
    expect(detectForVideo.mock.calls.map(([, at]) => at)).toEqual([101, 102, 200, 5])
  })

  it('are made one at a time: MediaPipe hands each its runtime through one global', async () => {
    let making = 0
    let most = 0
    const slow = async () => {
      most = Math.max(most, ++making)
      await new Promise((r) => setTimeout(r, 5))
      making--
      return {}
    }
    const tasks = new MediaPipeTasks(scripts({ HandLandmarker: slow, FaceLandmarker: slow, AudioClassifier: slow }))
    await Promise.all([tasks.load('hand'), tasks.load('face'), tasks.loadAudio()])
    expect(most).toBe(1)
  })

  it('go on being made after one fails', async () => {
    const tasks = new MediaPipeTasks(scripts({ HandLandmarker: async () => { throw new Error('no WebGL') }, FaceLandmarker: {} }))
    const [hand, face] = await Promise.allSettled([tasks.load('hand'), tasks.load('face')])
    expect(hand).toMatchObject({ status: 'rejected', reason: { message: 'no WebGL' } })
    expect(face.status).toBe('fulfilled')
  })
})
