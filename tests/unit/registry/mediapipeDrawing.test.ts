import { describe, expect, it, vi } from 'vitest'
import { drawConnections, drawLabel, drawLandmarks } from '@/registry/ai/utils/mediapipe-drawing'

/** What MediaPipe's nodes draw over their video. */
const canvas = () => ({
  save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
  arc: vi.fn(), fill: vi.fn(), textAlign: 'center' as CanvasTextAlign,
  aligned: [] as string[],
  fillText() { this.aligned.push(this.textAlign) },
})
const as2d = (c: ReturnType<typeof canvas>) => c as unknown as CanvasRenderingContext2D
const point = (x: number, visibility?: number) => ({ x, y: 0.5, z: 0, visibility })

describe("a skeleton over a node's video", () => {
  it("is drawn for a hand or a face, whose points' visibility is always 0", () => {
    const c = canvas()
    const hand = [point(0.1, 0), point(0.2, 0), point(0.3, 0)]
    drawConnections(as2d(c), hand, [[0, 1], [1, 2]], 100, 100)
    drawLandmarks(as2d(c), hand, 100, 100)
    expect(c.stroke).toHaveBeenCalledTimes(2)
    expect(c.arc).toHaveBeenCalledTimes(3)
  })

  it('leaves out what a pose says is out of sight', () => {
    const c = canvas()
    const body = [point(0.1, 0.9), point(0.2, 0.1), point(0.3, 0)]
    drawConnections(as2d(c), body, [[0, 1], [1, 2]], 100, 100)
    drawLandmarks(as2d(c), body, 100, 100)
    expect(c.stroke).toHaveBeenCalledTimes(1)
    expect(c.arc).toHaveBeenCalledTimes(1)
  })

  it('writes a label from its left, whatever was centred before', () => {
    const c = canvas()
    drawLabel(as2d(c), 'RIGHT', 8, 18)
    expect(c.aligned).toEqual(['left'])
  })
})
