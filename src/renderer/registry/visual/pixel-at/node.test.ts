import { describe, it, expect, beforeEach, vi } from 'vitest'

// Its read-back is a mock of its own, not the scripted renderer's: the stories in node.vectors.ts
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const { probe } = vi.hoisted(() => ({ probe: vi.fn() }))
vi.mock('@latch/engine-ts/shared/visual/probe', () => ({ probeTexture: probe }))

import spec from '@latch/engine-ts/nodes/visual/pixel-at'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => {
  resetNodeState()
  probe.mockReset()
})

describe('pixel-at (Pixel At)', () => {
  it('samples at X/Y (clamped) and outputs the colour read back', async () => {
    probe.mockReturnValue({ data: new Uint8Array([255, 128, 0, 255]), hasSource: true })
    const [out] = await runFrames(spec, [{ inputs: { source: {}, x: 2, y: 0.25 } }], 'pa1')
    const values = probe.mock.calls[0][5] as { name: string; value: number }[]
    expect(values).toEqual([{ name: 'u_x', type: 'float', value: 1 }, { name: 'u_y', type: 'float', value: 0.25 }])
    expect(out.get('r')).toBe(1)
    expect(out.get('g')).toBeCloseTo(128 / 255)
    expect(out.get('color')).toEqual([1, 128 / 255, 0, 1])
  })

  it('keeps the last colour while a read is in flight, and clears without a source', async () => {
    probe
      .mockReturnValueOnce({ data: new Uint8Array([0, 0, 255, 255]), hasSource: true })
      .mockReturnValueOnce({ data: null, hasSource: true })
      .mockReturnValueOnce({ data: null, hasSource: false })
    const outs = await runFrames(spec, [{ inputs: { source: {} } }, { inputs: { source: {} } }, { inputs: {} }], 'pa2')
    expect(outs[1].get('b')).toBe(1)
    expect(outs[2].get('b')).toBe(0)
  })
})
