/**
 * runLiveDetection tests — the shared loop behind object-detection-live (Tier A)
 * and object-detection-yolo (Tier B). Exercised through both wrappers with the
 * detect backend mocked. (In happy-dom, canvas.getContext('2d') is null, so the
 * overlay-draw block is skipped and no renderer/WebGL is touched.)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// happy-dom has no ImageData; convertToImageData uses `instanceof ImageData`.
class FakeImageData {
  width: number
  height: number
  data: Uint8ClampedArray
  constructor(w: number, h: number) {
    this.width = w
    this.height = h
    this.data = new Uint8ClampedArray(w * h * 4)
  }
}
(globalThis as unknown as { ImageData: unknown }).ImageData = FakeImageData

// happy-dom's <canvas> has no getContext; return null so the overlay-draw block
// (which would otherwise touch the WebGL renderer) is skipped.
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
}

const detections = [
  { label: 'cat', score: 0.7, box: { xmin: 1, ymin: 2, xmax: 3, ymax: 4 } },
  { label: 'dog', score: 0.95, box: { xmin: 5, ymin: 6, xmax: 7, ymax: 8 } },
]
// vi.mock is hoisted above const declarations, so create the spies via vi.hoisted.
const { detectYolo, detectObjects, estimateDepth, isModelLoaded } = vi.hoisted(() => ({
  detectYolo: vi.fn(),
  detectObjects: vi.fn(),
  estimateDepth: vi.fn(),
  isModelLoaded: vi.fn(() => true),
}))

vi.mock('@/services/ai/AIInference', () => ({
  aiInference: {
    detectYolo,
    detectObjects,
    estimateDepth,
    // Catalog models count as loaded here (the "model needed" gate has its own test below).
    isModelLoaded,
    getModelInfo: () => undefined,
    getDefaultModel: (task: string) => (task === 'depth-estimation' ? 'onnx-community/depth-anything-v2-small' : ''),
  },
}))

import { modelNeeds } from '@/services/ai/modelNeeds'
import { objectDetectionYoloExecutor } from '@latch/engine-ts/nodes/ai/object-detection-yolo'
import { objectDetectionLiveExecutor } from '@latch/engine-ts/nodes/ai/object-detection-live'
import { depthEstimationExecutor } from '@latch/engine-ts/nodes/ai/depth-estimation'
import type { ExecutionContext } from '@/engine/ExecutionEngine'

function ctx(nodeId: string, controls: Record<string, unknown>, frameCount: number): ExecutionContext {
  return {
    nodeId,
    inputs: new Map<string, unknown>([['source', new ImageData(4, 4)]]),
    controls: new Map<string, unknown>(Object.entries(controls)),
    definition: { controls: [] } as unknown as ExecutionContext['definition'],
    deltaTime: 1 / 60,
    totalTime: 0,
    frameCount,
  }
}

// Several turns: the detector's async chain can need more than one under a loaded test run.
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) }

describe('runLiveDetection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    detectYolo.mockResolvedValue(detections)
    detectObjects.mockResolvedValue(detections)
    estimateDepth.mockResolvedValue({ width: 0, height: 0, channels: 1, data: [] })
  })

  it('throttles by interval, caches results, and reports topLabel (YOLO)', async () => {
    // Frame 0: kicks off detection; reports loading until it resolves.
    const r0 = objectDetectionYoloExecutor(ctx('y1', { interval: 100, modelUrl: 'm' }, 0))
    expect(detectYolo).toHaveBeenCalledTimes(1)
    expect(r0.get('loading')).toBe(true)

    await flush() // let the async detect resolve + cache

    // Frame 1: within the interval → no new detection, serves cached results.
    const r1 = objectDetectionYoloExecutor(ctx('y1', { interval: 100, modelUrl: 'm' }, 1))
    expect(detectYolo).toHaveBeenCalledTimes(1) // throttled, not re-run
    expect(r1.get('count')).toBe(2)
    expect(r1.get('detections')).toEqual(detections)
    expect(r1.get('topLabel')).toBe('dog') // highest score
    expect(r1.get('loading')).toBe(false)
  })

  it('re-runs after the interval elapses', async () => {
    objectDetectionYoloExecutor(ctx('y2', { interval: 5, modelUrl: 'm' }, 0))
    await flush()
    objectDetectionYoloExecutor(ctx('y2', { interval: 5, modelUrl: 'm' }, 2)) // 2 < 5: skip
    expect(detectYolo).toHaveBeenCalledTimes(1)
    objectDetectionYoloExecutor(ctx('y2', { interval: 5, modelUrl: 'm' }, 10)) // 10-0 >= 5: run
    expect(detectYolo).toHaveBeenCalledTimes(2)
  })

  it('drives the same loop for the Tier A (transformers) node', async () => {
    objectDetectionLiveExecutor(ctx('l1', { interval: 100 }, 0))
    expect(detectObjects).toHaveBeenCalledTimes(1)
    await flush()
    const r1 = objectDetectionLiveExecutor(ctx('l1', { interval: 100 }, 1))
    expect(detectObjects).toHaveBeenCalledTimes(1)
    expect(r1.get('count')).toBe(2)
    expect(r1.get('topLabel')).toBe('dog')
  })

  it('an unloaded catalog detector asks for its model instead of downloading on the first frame', () => {
    isModelLoaded.mockReturnValue(false)
    try {
      const r = objectDetectionLiveExecutor(ctx('l-gate', { interval: 1 }, 0))
      expect(detectObjects).not.toHaveBeenCalled()
      expect(r.get('error')).toMatch(/Model not loaded/)
      expect(modelNeeds.get('l-gate')?.task).toBe('object-detection')
    } finally {
      isModelLoaded.mockReturnValue(true)
    }
  })

  // Previously-swallowed inference catches now surface on the public `error` port
  // (the STT pattern applied to the texture-render nodes), cleared by the next success.
  it('surfaces a swallowed detect error on the error port, cleared on the next success', async () => {
    detectYolo.mockRejectedValueOnce(new Error('detect-boom'))
    objectDetectionYoloExecutor(ctx('y-err', { interval: 100, modelUrl: 'm' }, 0))
    await flush()

    // Within the interval → no re-run; the cached failure is on `error`.
    const r1 = objectDetectionYoloExecutor(ctx('y-err', { interval: 100, modelUrl: 'm' }, 1))
    expect(r1.get('error')).toBe('detect-boom')
    expect(r1.get('loading')).toBe(false)

    // Force a re-run past the interval; this one succeeds → error clears.
    objectDetectionYoloExecutor(ctx('y-err', { interval: 5, modelUrl: 'm' }, 10))
    await flush()
    const r2 = objectDetectionYoloExecutor(ctx('y-err', { interval: 100, modelUrl: 'm' }, 11))
    expect(r2.get('error')).toBe('')
  })

  it('depth: surfaces a swallowed estimate error on the error port, cleared on the next success', async () => {
    estimateDepth.mockRejectedValueOnce(new Error('depth-boom'))
    depthEstimationExecutor(ctx('d-err', { interval: 100 }, 0))
    expect(estimateDepth).toHaveBeenCalledTimes(1)
    await flush()

    const r1 = depthEstimationExecutor(ctx('d-err', { interval: 100 }, 1))
    expect(r1.get('error')).toBe('depth-boom')

    // Re-run past the interval; success clears the error.
    depthEstimationExecutor(ctx('d-err', { interval: 5 }, 10))
    await flush()
    const r2 = depthEstimationExecutor(ctx('d-err', { interval: 100 }, 11))
    expect(r2.get('error')).toBe('')
  })
})
