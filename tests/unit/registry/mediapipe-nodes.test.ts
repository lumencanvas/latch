/**
 * The six MediaPipe vision nodes against a stand-in service: what each makes of a result, of no
 * result, while the model loads and on an error, and what it holds while turned off or without
 * video. The service's own helpers (gesture, finger tips, head rotation, face box) are the real ones.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  loading: false,
  result: null as unknown,
  error: null as Error | null,
  calls: [] as Array<[string, unknown, number]>,
}))
vi.mock('@/services/ai/MediaPipeService', async (orig) => {
  const real = await orig<typeof import('@/services/ai/MediaPipeService')>()
  const detect = (name: string) => async (video: unknown, timestamp: number) => {
    h.calls.push([name, video, timestamp])
    if (h.error) throw h.error
    return h.result
  }
  return {
    ...real,
    mediaPipeService: {
      isLoading: () => h.loading,
      pacesItself: () => false,
      detectHands: detect('hands'),
      detectFace: detect('face'),
      detectPose: detect('pose'),
      recognizeGestures: detect('gestures'),
      detectObjects: detect('objects'),
      segmentImage: detect('segment'),
    },
  }
})

import hand from '@latch/engine-ts/nodes/ai/mediapipe-hand'
import face from '@latch/engine-ts/nodes/ai/mediapipe-face'
import pose from '@latch/engine-ts/nodes/ai/mediapipe-pose'
import gesture from '@latch/engine-ts/nodes/ai/mediapipe-gesture'
import object from '@latch/engine-ts/nodes/ai/mediapipe-object'
import segmentation from '@latch/engine-ts/nodes/ai/mediapipe-segmentation'
import {
  calculateFaceBox,
  extractFingerTips,
  extractHeadRotation,
  recognizeGesture,
} from '@/services/ai/MediaPipeService'
import { runNode, resetNodeState } from '../../helpers/testNode'
import type { NodeSpec } from '@/engine/defineNode'

const video = { tagName: 'VIDEO' }
const run = (spec: NodeSpec, controls: Record<string, unknown> = {}, withVideo = true) =>
  runNode(spec, { nodeId: 'mp', controls, inputs: withVideo ? { video } : {}, totalTime: 2.5 })
const pt = (x: number, y: number, z = 0) => ({ x, y, z })
const handAt = (dx: number) =>
  Array.from({ length: 21 }, (_, i) => pt(0.3 + dx + (i % 5) * 0.02, 0.8 - i * 0.03))

beforeEach(() => {
  resetNodeState()
  Object.assign(h, { loading: false, result: null, error: null, calls: [] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('MediaPipe Hand', () => {
  const left = handAt(0)
  const right = handAt(0.3)
  const twoHands = () => ({
    landmarks: [left, right],
    worldLandmarks: [[pt(1, 1, 1)], [pt(2, 2, 2)]],
    handedness: [
      { categoryName: 'Left', score: 0.9 },
      { categoryName: 'Right', score: 0.8 },
    ],
  })
  const noHands = { landmarks: [], worldLandmarks: [], handedness: [] }

  it('outputs the chosen hand and every hand, asking with the frame time', async () => {
    h.result = twoHands()
    const out = await run(hand, { handIndex: 1 })
    expect(h.calls[0]).toEqual(['hands', video, 2500])
    expect(out.get('landmarks')).toBe(right)
    expect(out.get('worldLandmarks')).toEqual([pt(2, 2, 2)])
    expect([
      out.get('handedness'),
      out.get('confidence'),
      out.get('handCount'),
      out.get('detected'),
    ]).toEqual(['Right', 0.8, 2, true])
    expect(out.get('gestureType')).toBe(recognizeGesture(right))
    expect(out.get('fingerTips')).toEqual(extractFingerTips(right))
    expect((out.get('allHands') as Array<{ handedness: string }>).map((x) => x.handedness)).toEqual(
      ['Left', 'Right']
    )
    expect((await run(hand, { handIndex: 0 })).get('landmarks')).toBe(left)
    expect((await run(hand, { handIndex: 5 })).get('handedness')).toBe('Right') // past the last: the last
  })

  it('with no hand in view, outputs none', async () => {
    h.result = noHands
    const out = await run(hand)
    expect([
      out.get('landmarks'),
      out.get('handCount'),
      out.get('fingerTips'),
      out.get('detected'),
    ]).toEqual([[], 0, null, false])
  })

  it('while the model loads, says so and asks nothing', async () => {
    h.loading = true
    const out = await run(hand)
    expect([out.get('loading'), out.get('detected')]).toEqual([true, false])
    expect(h.calls).toHaveLength(0)
  })

  it('on an error, says why and keeps the last hand', async () => {
    h.result = twoHands()
    await run(hand)
    h.error = new Error('wasm aborted')
    const out = await run(hand)
    expect(out.get('_error')).toBe('wasm aborted')
    expect([out.get('landmarks'), out.get('detected')]).toEqual([left, false])
  })

  it('turned off or without video, holds the last hand, and no hand once it has gone', async () => {
    h.result = twoHands()
    await run(hand)
    const held = await run(hand, { enabled: false })
    expect([held.get('landmarks'), held.get('handCount'), held.get('detected')]).toEqual([
      left,
      2,
      false,
    ])
    expect(h.calls).toHaveLength(1)
    h.result = noHands
    await run(hand)
    for (const out of [await run(hand, { enabled: false }), await run(hand, {}, false)]) {
      expect([
        out.get('landmarks'),
        out.get('worldLandmarks'),
        out.get('handedness'),
        out.get('confidence'),
      ]).toEqual([[], [], '', 0])
      expect([
        out.get('gestureType'),
        out.get('fingerTips'),
        out.get('handCount'),
        out.get('allHands'),
      ]).toEqual(['unknown', null, 0, []])
    }
  })
})

describe('MediaPipe Face', () => {
  const mesh = Array.from({ length: 468 }, (_, i) =>
    pt(0.4 + (i % 20) * 0.01, 0.3 + Math.floor(i / 20) * 0.01)
  )
  const c = Math.cos(Math.PI / 6)
  const s = Math.sin(Math.PI / 6)
  const turned = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1] // 30° about the vertical
  const shapes = {
    jawOpen: 0.6,
    eyeBlinkLeft: 0.9,
    eyeBlinkRight: 0.1,
    browInnerUp: 0.3,
    browOuterUpLeft: 0.6,
    browOuterUpRight: 0.9,
    mouthSmileLeft: 0.4,
    mouthSmileRight: 0.8,
  }
  const aFace = (matrices: number[][] = [turned]) => ({
    landmarks: [mesh],
    blendshapes: [
      {
        categories: Object.entries(shapes).map(([categoryName, score]) => ({
          categoryName,
          score,
        })),
      },
    ],
    transformationMatrixes: matrices,
  })
  const noFace = { landmarks: [], blendshapes: [], transformationMatrixes: [] }

  it('outputs the face, its expression and which way it is turned', async () => {
    h.result = aFace()
    const out = await run(face)
    const rot = extractHeadRotation(turned)
    expect(Math.abs(rot.yaw)).toBeCloseTo(30)
    expect([out.get('pitch'), out.get('yaw'), out.get('roll')]).toEqual([
      rot.pitch,
      rot.yaw,
      rot.roll,
    ])
    expect(out.get('headRotation')).toEqual(rot)
    expect(out.get('faceBox')).toEqual(calculateFaceBox(mesh))
    expect(out.get('blendshapes')).toEqual(shapes)
    expect([out.get('mouthOpen'), out.get('eyeBlinkLeft'), out.get('eyeBlinkRight')]).toEqual([
      0.6, 0.9, 0.1,
    ])
    expect(out.get('browRaise')).toBeCloseTo(0.6)
    expect(out.get('smile')).toBeCloseTo(0.6)
    expect(out.get('detected')).toBe(true)
  })

  it('with no rotation matrix, faces straight ahead', async () => {
    h.result = aFace([])
    const out = await run(face)
    expect([out.get('pitch'), out.get('yaw'), out.get('roll'), out.get('detected')]).toEqual([
      0,
      0,
      0,
      true,
    ])
  })

  it('with no face, outputs none; on an error says why', async () => {
    h.result = noFace
    const out = await run(face)
    expect([
      out.get('landmarks'),
      out.get('headRotation'),
      out.get('mouthOpen'),
      out.get('detected'),
    ]).toEqual([[], null, 0, false])
    h.error = new Error('lost context')
    expect((await run(face)).get('_error')).toBe('lost context')
  })

  it('turned off, holds the last face, and no face once it has gone', async () => {
    h.result = aFace()
    await run(face)
    expect((await run(face, { enabled: false })).get('landmarks')).toBe(mesh)
    h.result = noFace
    await run(face)
    for (const out of [await run(face, { enabled: false }), await run(face, {}, false)]) {
      expect([
        out.get('landmarks'),
        out.get('blendshapes'),
        out.get('headRotation'),
        out.get('faceBox'),
      ]).toEqual([[], {}, null, null])
    }
  })
})

describe('MediaPipe Pose', () => {
  const body = Array.from({ length: 33 }, (_, i) =>
    i === 0 ? pt(0.5, 0.1) : { ...pt(i / 33, 0.5), visibility: i / 33 }
  )
  const aBody = () => ({ landmarks: [body], worldLandmarks: [[pt(0, 1, 0)]] })
  const noBody = { landmarks: [], worldLandmarks: [] }

  it('outputs the body, its named joints and how visible each point is', async () => {
    h.result = aBody()
    const out = await run(pose)
    const joints = {
      nose: 0,
      leftShoulder: 11,
      rightShoulder: 12,
      leftElbow: 13,
      rightElbow: 14,
      leftWrist: 15,
      rightWrist: 16,
      leftHip: 23,
      rightHip: 24,
    }
    for (const [name, i] of Object.entries(joints)) expect(out.get(name), name).toBe(body[i])
    const vis = out.get('visibility') as Record<string, number>
    expect([vis.landmark_0, vis.landmark_11, Object.keys(vis).length]).toEqual([1, 11 / 33, 33]) // no visibility reads as 1
    expect(out.get('worldLandmarks')).toEqual([pt(0, 1, 0)])
    expect(out.get('detected')).toBe(true)
  })

  it('a joint it did not get is null', async () => {
    h.result = { landmarks: [body.slice(0, 12)], worldLandmarks: [] }
    const out = await run(pose)
    expect([out.get('leftShoulder'), out.get('rightShoulder'), out.get('rightHip')]).toEqual([
      body[11],
      null,
      null,
    ])
  })

  it('turned off, holds the last body, and no body once it has gone', async () => {
    h.result = aBody()
    await run(pose)
    expect((await run(pose, { enabled: false })).get('landmarks')).toBe(body)
    h.result = noBody
    expect((await run(pose)).get('detected')).toBe(false)
    for (const out of [await run(pose, { enabled: false }), await run(pose, {}, false)]) {
      expect([out.get('landmarks'), out.get('worldLandmarks'), out.get('visibility')]).toEqual([
        [],
        [],
        {},
      ])
    }
  })
})

describe('MediaPipe Gesture', () => {
  const a = handAt(0)
  const b = handAt(0.3)
  const seen = (top: number, second = 0.3) => ({
    gestures: [
      [{ categoryName: 'Thumb_Up', score: top }],
      [{ categoryName: 'Open_Palm', score: second }],
    ],
    landmarks: [a, b],
    handedness: [{ categoryName: 'Right' }, { categoryName: 'Left' }],
  })

  it('outputs the first hand’s gesture, and lists every hand sure enough', async () => {
    h.result = seen(0.9)
    const out = await run(gesture)
    expect([
      out.get('gesture'),
      out.get('confidence'),
      out.get('handedness'),
      out.get('handCount'),
      out.get('detected'),
    ]).toEqual(['Thumb_Up', 0.9, 'Right', 2, true])
    expect(out.get('landmarks')).toBe(a)
    expect((out.get('allGestures') as Array<{ gesture: string }>).map((g) => g.gesture)).toEqual([
      'Thumb_Up',
    ]) // Open_Palm at 0.3 is under 0.5
  })

  it('a gesture under Min Confidence is no gesture', async () => {
    h.result = seen(0.3)
    const out = await run(gesture)
    expect([out.get('gesture'), out.get('confidence'), out.get('detected')]).toEqual([
      'None',
      0,
      false,
    ])
    expect(out.get('handCount')).toBe(2) // the hands are still there
    const lower = await run(gesture, { confidenceThreshold: 0.2 })
    expect([lower.get('gesture'), lower.get('confidence'), lower.get('detected')]).toEqual([
      'Thumb_Up',
      0.3,
      true,
    ])
  })

  it('with no hand, outputs no gesture', async () => {
    h.result = { gestures: [], landmarks: [], handedness: [] }
    const out = await run(gesture)
    expect([out.get('gesture'), out.get('handCount'), out.get('detected')]).toEqual([
      'None',
      0,
      false,
    ])
  })

  it('turned off, holds the last hand, and no hand once it has gone', async () => {
    h.result = seen(0.9)
    await run(gesture)
    expect((await run(gesture, { enabled: false })).get('landmarks')).toBe(a)
    h.result = { gestures: [], landmarks: [], handedness: [] }
    await run(gesture)
    expect((await run(gesture, { enabled: false })).get('landmarks')).toEqual([])
    h.loading = true
    expect((await run(gesture)).get('gesture')).toBe('None')
  })
})

describe('MediaPipe Object', () => {
  const box = (n: number) => ({ originX: n, originY: n, width: 10, height: 10 })
  const det = (categoryName: string, score: number, n: number) => ({
    categories: [{ categoryName, score }],
    boundingBox: box(n),
  })
  const scene = () => ({
    detections: [det('person', 0.9, 1), det('cup', 0.7, 2), det('Dog', 0.3, 3), det('cup', 0.6, 4)],
  })
  const labels = (out: Map<string, unknown>) =>
    (out.get('detections') as Array<{ categories: Array<{ categoryName: string }> }>).map(
      (d) => d.categories[0].categoryName
    )

  it('keeps what passes Min Confidence, and names the top one', async () => {
    h.result = scene()
    const out = await run(object)
    expect(labels(out)).toEqual(['person', 'cup', 'cup'])
    expect([
      out.get('count'),
      out.get('topLabel'),
      out.get('topConfidence'),
      out.get('detected'),
    ]).toEqual([3, 'person', 0.9, true])
    expect(out.get('topBox')).toEqual(box(1))
    expect(out.get('filtered')).toEqual(out.get('detections'))
  })

  it('filters by a list of labels in any case, and keeps at most Max Results', async () => {
    h.result = scene()
    expect(labels(await run(object, { labelFilter: ' Cup , bottle' }))).toEqual(['cup', 'cup'])
    expect(labels(await run(object, { minConfidence: 0.2, labelFilter: 'dog' }))).toEqual(['Dog'])
    expect(labels(await run(object, { maxResults: 1 }))).toEqual(['person'])
  })

  it('with nothing in view, outputs nothing', async () => {
    h.result = { detections: [] }
    const out = await run(object)
    expect([out.get('count'), out.get('topLabel'), out.get('topBox'), out.get('detected')]).toEqual(
      [0, '', null, false]
    )
  })

  it('turned off, holds the last objects, and none once they have gone', async () => {
    h.result = scene()
    await run(object)
    expect((await run(object, { enabled: false })).get('count')).toBe(3)
    h.result = { detections: [] }
    await run(object)
    const out = await run(object, { enabled: false })
    expect([out.get('detections'), out.get('count'), out.get('filtered')]).toEqual([[], 0, []])
  })
})

describe('MediaPipe Segmentation', () => {
  const mask = { mask: 1 }

  it('outputs the mask, and holds it while turned off', async () => {
    h.result = { categoryMask: mask }
    const out = await run(segmentation)
    expect([out.get('mask'), out.get('detected')]).toEqual([mask, true])
    expect((await run(segmentation, { enabled: false })).get('mask')).toBe(mask)
  })

  it('with no mask, outputs none, and holds none', async () => {
    h.result = { categoryMask: mask }
    await run(segmentation)
    h.result = null
    expect((await run(segmentation)).get('mask')).toBe(null)
    expect((await run(segmentation, { enabled: false })).get('mask')).toBe(null)
  })

  it('on an error, says why and keeps the last mask', async () => {
    h.result = { categoryMask: mask }
    await run(segmentation)
    h.error = new Error('gpu lost')
    const out = await run(segmentation)
    expect([out.get('mask'), out.get('_error')]).toEqual([mask, 'gpu lost'])
  })
})
