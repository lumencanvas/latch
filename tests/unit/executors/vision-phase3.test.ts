import { describe, it, expect, vi } from 'vitest'

const { isModelLoaded, segment } = vi.hoisted(() => ({ isModelLoaded: vi.fn(() => false), segment: vi.fn() }))
vi.mock('@/services/ai/AIInference', () => ({
  aiInference: { isModelLoaded, getModelInfo: () => undefined, getDefaultModel: () => 'Xenova/slimsam-77-uniform', segment },
}))

vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({ createTexture: () => ({ dispose() {} }), updateTexture() {} }) }))

import { easedBoxes, setCached, pendingOperations } from '@latch/engine-ts/shared/ai/shared'
import segmentSpec, { segmentAnythingExecutor } from '@latch/engine-ts/nodes/ai/segment-anything'
import { modelNeeds } from '@/services/ai/modelNeeds'

/** AI models plan, Phase 3: eased detection boxes and the Segment Anything node. */
describe('eased detection boxes', () => {
  const box = (label: string, x: number) => ({ label, score: 1, box: { xmin: x, ymin: 0, xmax: x + 10, ymax: 10 } })
  it('glide from the previous box with the same label, then land on the new one', () => {
    setCached('ease:prevBoxes', [box('cat', 0)])
    setCached('ease:detAt', 1000)
    const mid = easedBoxes('ease', [box('cat', 100)], 1075)[0]
    expect(mid.box.xmin).toBeGreaterThan(0)
    expect(mid.box.xmin).toBeLessThan(100)
    expect(easedBoxes('ease', [box('cat', 100)], 1200)[0].box.xmin).toBe(100)
    // A new label has nothing to glide from.
    expect(easedBoxes('ease', [box('dog', 50)], 1075)[0].box.xmin).toBe(50)
  })
})

describe('Segment Anything node', () => {
  it('offers the catalog model and outputs a cut-out and a mask', () => {
    const d = segmentSpec.definition
    expect(d.outputs.map((o) => o.id)).toEqual(expect.arrayContaining(['cutout', 'mask', 'score']))
    expect(segmentSpec.models).toEqual([{ task: 'mask-generation' }])
  })
  it('asks for its model instead of downloading on the first frame', () => {
    const canvas = document.createElement('canvas')
    const out = segmentAnythingExecutor({
      nodeId: 'seg-1', inputs: new Map<string, unknown>([['source', canvas]]), controls: new Map(), frameCount: 0, deltaTime: 1 / 60,
    } as never) as Map<string, unknown>
    expect(out.get('error')).toMatch(/Model not loaded/)
    expect(modelNeeds.get('seg-1')?.task).toBe('mask-generation')
  })
  it("asks for the image embedding by its own node id, so two Segment nodes don't share one picture", () => {
    isModelLoaded.mockReturnValueOnce(true)
    segment.mockResolvedValue({ width: 1, height: 1, data: new Uint8Array(1), score: 1 })
    const px = new ImageData(new Uint8ClampedArray(4), 1, 1)
    segmentAnythingExecutor({
      nodeId: 'seg-2', inputs: new Map<string, unknown>([['source', px]]), controls: new Map(), frameCount: 0, deltaTime: 1 / 60,
    } as never)
    expect(segment).toHaveBeenCalledTimes(1)
    expect(segment.mock.calls[0][2]).toMatchObject({ key: 'seg-2' })
  })

  it('a moved point decodes against the picture that was encoded, not a newer frame', async () => {
    isModelLoaded.mockReturnValue(true)
    segment.mockClear()
    segment.mockResolvedValue({ width: 1, height: 1, data: new Uint8Array(1), score: 1 })
    const a = new ImageData(new Uint8ClampedArray([9, 9, 9, 255]), 1, 1)
    const b = new ImageData(new Uint8ClampedArray([1, 1, 1, 255, 1, 1, 1, 255]), 2, 1)
    const run = async (source: ImageData, x: number, frameCount: number) => {
      segmentAnythingExecutor({ nodeId: 'seg-3', inputs: new Map<string, unknown>([['source', source], ['x', x]]), controls: new Map(), frameCount, deltaTime: 1 / 60 } as never)
      await pendingOperations.get('seg-3')
      setCached('seg-3:liveLatency', 0)
    }
    await run(a, 0.5, 1)
    await run(b, 0.7, 2) // same interval, the point moved, the source now shows something else
    expect(segment).toHaveBeenCalledTimes(2)
    const [sent, , opts] = segment.mock.calls[1]
    expect([sent.width, sent.data[0], opts.reuseEmbedding]).toEqual([1, 9, true])
    isModelLoaded.mockReturnValue(false)
  })
})
