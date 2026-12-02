import { describe, it, expect } from 'vitest'
import { LOW, canReuseEmbedding, gridPoints, labelSize, maskHas, paintLabels, pickSegments, validRegion } from '@/services/ai/segmentEverything'

/** A LOW×LOW logits mask: `inside` within [x0, x1] × [y0, y1] (inclusive), −5 elsewhere. */
function rect(x0: number, y0: number, x1: number, y1: number, inside = 5): Float32Array {
  const m = new Float32Array(LOW * LOW).fill(-5)
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[y * LOW + x] = inside
  return m
}
const opts = { minScore: 0.8, minArea: 0.001, maxSegments: 32 }

describe('Segment Everything maths (SlimSAM point grid)', () => {
  it('puts the prompts at the centres of an n×n grid', () => {
    expect(gridPoints(2)).toEqual([{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.25 }, { x: 0.25, y: 0.75 }, { x: 0.75, y: 0.75 }])
    expect(gridPoints(8)).toHaveLength(64)
  })

  it('knows the part of the 256² mask the picture covers, and the label map size', () => {
    expect(validRegion(640, 480)).toEqual({ w: 256, h: 192 })
    expect(validRegion(480, 640)).toEqual({ w: 192, h: 256 })
    expect(labelSize(1280, 720)).toEqual({ w: 512, h: 288 })
    expect(labelSize(320, 240)).toEqual({ w: 320, h: 240 })
  })

  it('keeps confident, stable, big-enough masks once each, largest first', () => {
    const big = rect(10, 10, 109, 109)
    const kept = pickSegments(
      [
        { logits: big, score: 0.9 },
        { logits: rect(10, 10, 108, 109), score: 0.85 }, // the same thing again (IoU 0.99)
        { logits: rect(150, 20, 169, 39), score: 0.95 }, // a small one elsewhere
        { logits: rect(200, 100, 239, 139), score: 0.5 }, // not confident
        { logits: rect(0, 0, 1, 1), score: 0.99 }, // 4 px: under Min Size
        { logits: rect(30, 150, 80, 180, 0.5), score: 0.99 }, // unstable: all between 0 and 1
        { logits: rect(250, 200, 255, 255), score: 0.99 }, // only outside the picture (rows ≥ 192)
      ],
      256, 192, opts,
    )
    expect(kept.map((k) => k.score)).toEqual([0.9, 0.95])
    expect(kept[0].logits).toBe(big)
    expect(kept[0].box).toEqual([10, 10, 109, 109])
    expect(kept[0].count).toBe(100 * 100)
  })

  it('a nested part is its own segment; Max Segments keeps the most confident', () => {
    const whole = { logits: rect(0, 0, 99, 99), score: 0.9 }
    const part = { logits: rect(20, 20, 39, 39), score: 0.95 }
    expect(pickSegments([whole, part], 256, 192, opts)).toHaveLength(2)
    expect(pickSegments([whole, part], 256, 192, { ...opts, maxSegments: 1 }).map((k) => k.score)).toEqual([0.95])
  })

  it('paints smaller segments over larger ones, sampled up to the output size', () => {
    const kept = pickSegments([{ logits: rect(0, 0, 99, 99), score: 0.9 }, { logits: rect(40, 40, 59, 59), score: 0.9 }], 256, 192, opts)
    const { labels, masks } = paintLabels(kept, 256, 192, 512, 384)
    const at = (x: number, y: number) => labels[y * 512 + x]
    expect(at(100, 100)).toBe(2) // inside the small one (low-res 50,50)
    expect(at(20, 20)).toBe(1) // the big one only
    expect(at(300, 300)).toBe(0) // neither
    // Each segment's own mask is whole: the big one still covers where the small one sits on top.
    expect(maskHas(masks[0], 100 * 512 + 100)).toBe(true)
    expect(maskHas(masks[1], 100 * 512 + 100)).toBe(true)
    expect(maskHas(masks[1], 20 * 512 + 20)).toBe(false)
    expect(maskHas(masks[0], 300 * 512 + 300)).toBe(false)
  })

  it("reuses the cached picture only for the node that made it, and only when asked", () => {
    expect(canReuseEmbedding({ key: 'a' }, true, 'a')).toBe(true)
    expect(canReuseEmbedding({ key: 'a' }, true, 'b')).toBe(false) // another Segment node's picture
    expect(canReuseEmbedding({ key: 'a' }, false, 'a')).toBe(false)
    expect(canReuseEmbedding(null, true, 'a')).toBe(false)
  })
})
