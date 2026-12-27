import { describe, it, expect, beforeEach, vi } from 'vitest'

// Its read-back is a mock of its own, not the scripted renderer's: the stories in node.vectors.ts
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const { probe } = vi.hoisted(() => ({ probe: vi.fn() }))
vi.mock('@latch/engine-ts/shared/visual/probe', () => ({ probeTexture: probe }))

import spec from '@latch/engine-ts/nodes/visual/analyze-image'
import { analyzePixels } from '@latch/engine-ts/nodes/visual/analyze-image/logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => {
  resetNodeState()
  probe.mockReset()
})

describe('analyzePixels', () => {
  it('averages colour and finds the brightest cell (bottom row first)', () => {
    // 2 × 2: bottom row black, black; top row red, white.
    const data = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255, 255, 0, 0, 255, 255, 255, 255, 255])
    const s = analyzePixels(data, 2, 2)
    expect(s.color).toEqual([0.5, 0.25, 0.25])
    expect(s.brightness).toBeCloseTo(0.2126 * 0.5 + 0.7152 * 0.25 + 0.0722 * 0.25)
    expect([s.brightestX, s.brightestY]).toEqual([0.75, 0.75])
  })

  it('reports the middle of a flat bright area', () => {
    // 4 × 1, the right three equally white.
    const data = new Uint8Array([0, 0, 0, 255, ...Array(12).fill(255)])
    expect(analyzePixels(data, 4, 1).brightestX).toBeCloseTo(2.5 / 4)
  })
})

describe('analyze-image (Analyze Image)', () => {
  it('holds the last finished read until the next one', async () => {
    const white = new Uint8Array(64 * 64 * 4).fill(255)
    probe.mockReturnValueOnce({ data: white, hasSource: true }).mockReturnValueOnce({ data: null, hasSource: true })
    const [a, b] = await runFrames(spec, [{ inputs: { source: {} } }, { inputs: { source: {} } }], 'ai1')
    expect(a.get('brightness')).toBeCloseTo(1)
    expect(b.get('brightness')).toBeCloseTo(1)
    expect(b.get('color')).toEqual([1, 1, 1])
  })

  it('outputs neutral values with no source, and passes on errors', async () => {
    probe.mockReturnValue({ data: null, hasSource: false, error: 'Unsupported source. Connect a texture or video feed.' })
    const [out] = await runFrames(spec, [{ inputs: { source: 'bad' } }], 'ai2')
    expect(out.get('brightness')).toBe(0)
    expect(out.get('brightestX')).toBe(0.5)
    expect(out.get('_error')).toMatch(/Unsupported/)
  })
})
