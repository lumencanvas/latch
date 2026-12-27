import { describe, it, expect, vi, beforeEach } from 'vitest'

const { ai, renderer } = vi.hoisted(() => ({
  ai: {
    isModelLoaded: vi.fn(() => false),
    getModelInfo: () => undefined,
    getDefaultModel: () => 'Xenova/slimsam-77-uniform',
    segmentEverything: vi.fn(),
  },
  renderer: { createTexture: vi.fn(() => ({ dispose: vi.fn() })), updateTexture: vi.fn() },
}))
vi.mock('@/services/ai/AIInference', () => ({ aiInference: ai }))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => renderer }))

import spec, { segmentEverythingExecutor, segmentList, segmentPixels, segmentColor, everythingStates, fingerprint, type SegmentResult } from '@latch/engine-ts/nodes/ai/segment-everything'
import { pendingOperations, setCached } from '@latch/engine-ts/shared/ai/shared'
import { modelNeeds } from '@/services/ai/modelNeeds'
import { makeContext } from '../../../../../tests/unit/_helpers/executionContext'

const image = (w: number, h: number, rgb: [number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4)
  return new ImageData(data, w, h)
}
const result: SegmentResult = {
  width: 2,
  height: 1,
  labels: new Uint8Array([1, 2]),
  segments: [
    { score: 0.9, area: 0.5, box: [0, 0, 0.5, 1] },
    { score: 0.8, area: 0.25, box: [0.5, 0, 1, 1] },
  ],
}

describe('Segment Everything node (7.4, SlimSAM)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    everythingStates.disposeAll()
  })

  it('runs on the Segment Anything model and outputs the map, overlay, mask and list', () => {
    expect(spec.models).toEqual([{ task: 'mask-generation' }])
    expect(spec.definition.outputs.map((o) => o.id).slice(0, 7)).toEqual(['segments', 'overlay', 'mask', 'list', 'count', 'loading', 'error'])
  })

  it('asks for its model instead of downloading on the first frame', () => {
    const out = segmentEverythingExecutor(makeContext({ source: image(4, 4, [0, 0, 0]) }, {}, { nodeId: 'se-need' })) as Map<string, unknown>
    expect(out.get('error')).toMatch(/Model not loaded/)
    expect(modelNeeds.get('se-need')?.task).toBe('mask-generation')
    expect(ai.segmentEverything).not.toHaveBeenCalled()
  })

  it('lists segments as detections in source pixels, largest first', () => {
    expect(segmentList(result, 200, 100)).toEqual([
      { label: 'segment 0', index: 0, score: 0.9, area: 0.5, box: { xmin: 0, ymin: 0, xmax: 100, ymax: 100 } },
      { label: 'segment 1', index: 1, score: 0.8, area: 0.25, box: { xmin: 100, ymin: 0, xmax: 200, ymax: 100 } },
    ])
  })

  it('colours each segment, lays them over the source, and masks the chosen one', () => {
    expect(segmentColor(0)).not.toEqual(segmentColor(1))
    const src = image(2, 1, [10, 20, 30])
    const none: SegmentResult = { ...result, labels: new Uint8Array([1, 0]) }
    const p = segmentPixels(none, src, 0, 0)
    expect([p.segments[3], p.segments[7]]).toEqual([255, 0]) // coloured, clear
    expect([...p.overlay.slice(0, 3)]).toEqual([10, 20, 30]) // opacity 0: the source
    expect([p.mask[0], p.mask[4]]).toEqual([255, 0]) // segment 0 white, the rest black
    expect(segmentPixels(none, src, 1, 0).mask[0]).toBe(0) // index 1: not this pixel
    expect([...segmentPixels(none, src, 0, 1).overlay.slice(0, 3)]).toEqual(segmentColor(0)) // opacity 1: the colour
  })

  it("runs on a new picture with its node's key, then decodes again on the same picture when settings change", async () => {
    ai.isModelLoaded.mockReturnValue(true)
    ai.segmentEverything.mockResolvedValue(result)
    const src = image(4, 2, [0, 0, 0])
    const ctx = (controls: Record<string, unknown>) => makeContext({ source: src }, controls, { nodeId: 'se-run', frameCount: 1 })
    segmentEverythingExecutor(ctx({}))
    expect(ai.segmentEverything).toHaveBeenCalledTimes(1)
    expect(ai.segmentEverything.mock.calls[0][1]).toMatchObject({ perSide: 8, minScore: 0.8, minArea: 0.005, maxSegments: 32, reuseEmbedding: false, key: 'se-run' })
    await pendingOperations.get('se-run')
    setCached('se-run:liveLatency', 0) // no back-off from the live-run throttle in this test

    // The result reached the outputs; a changed Min Confidence decodes the same picture again.
    const out = segmentEverythingExecutor(ctx({ minScore: 0.9 })) as Map<string, unknown>
    expect(out.get('count')).toBe(2)
    expect((out.get('list') as Array<{ label: string }>).map((s) => s.label)).toEqual(['segment 0', 'segment 1'])
    expect(out.get('mask')).toBeTruthy()
    expect(ai.segmentEverything).toHaveBeenCalledTimes(2)
    expect(ai.segmentEverything.mock.calls[1][1]).toMatchObject({ minScore: 0.9, reuseEmbedding: true, key: 'se-run' })
    await pendingOperations.get('se-run')

    // A new Mask Index only redraws: no model run.
    const updates = renderer.updateTexture.mock.calls.length
    segmentEverythingExecutor(ctx({ minScore: 0.9, index: 1 }))
    expect(ai.segmentEverything).toHaveBeenCalledTimes(2)
    expect(renderer.updateTexture.mock.calls.length).toBeGreaterThan(updates)
    setCached('se-run:result', null)
  })

  it("the Mask is the segment's whole mask, also where a smaller segment is painted over it", () => {
    const src = image(2, 1, [0, 0, 0])
    // Pixel 1 is labelled 2 (the small segment on top) but is inside segment 0 as well.
    const nested: SegmentResult = { ...result, labels: new Uint8Array([1, 2]), masks: [new Uint8Array([0b11]), new Uint8Array([0b10])] }
    const p = segmentPixels(nested, src, 0, 0)
    expect([p.mask[0], p.mask[4]]).toEqual([255, 255])
    expect([segmentPixels(nested, src, 1, 0).mask[0], segmentPixels(nested, src, 1, 0).mask[4]]).toEqual([0, 255])
  })

  it('decodes new settings against the picture it encoded, and leaves a still picture alone', async () => {
    ai.isModelLoaded.mockReturnValue(true)
    ai.segmentEverything.mockResolvedValue(result)
    const first = image(4, 2, [10, 10, 10])
    const run = async (source: ImageData, frameCount: number, controls: Record<string, unknown> = {}) => {
      segmentEverythingExecutor(makeContext({ source }, { interval: 10, ...controls }, { nodeId: 'se-still', frameCount }))
      await pendingOperations.get('se-still')
      setCached('se-still:liveLatency', 0)
    }
    await run(first, 1)
    expect(ai.segmentEverything).toHaveBeenCalledTimes(1)

    // Ten frames on, the same still picture: nothing to run.
    await run(image(4, 2, [10, 10, 10]), 11)
    expect(ai.segmentEverything).toHaveBeenCalledTimes(1)

    // A setting changes while the source shows something else (and another size): the encoded picture is used.
    await run(image(2, 4, [200, 0, 0]), 12, { minScore: 0.9 })
    expect(ai.segmentEverything).toHaveBeenCalledTimes(2)
    const [sent, opts] = ai.segmentEverything.mock.calls[1]
    expect([sent.width, sent.height, sent.data[0]]).toEqual([4, 2, 10])
    expect(opts).toMatchObject({ reuseEmbedding: true })

    // The interval comes round on a changed picture: it is encoded.
    await run(image(2, 4, [200, 0, 0]), 22, { minScore: 0.9 })
    expect(ai.segmentEverything).toHaveBeenCalledTimes(3)
    expect(ai.segmentEverything.mock.calls[2][1]).toMatchObject({ reuseEmbedding: false })
    expect(fingerprint(image(4, 2, [1, 2, 3]))).not.toBe(fingerprint(image(4, 2, [1, 2, 4])))
    setCached('se-still:result', null)
    setCached('se-still:encoded', null)
  })
})
