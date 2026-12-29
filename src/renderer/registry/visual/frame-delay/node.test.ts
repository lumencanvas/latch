import { describe, it, expect, beforeEach, vi } from 'vitest'

// Its renderer is a mock of its own, not the scripted one: the stories in node.vectors.ts are
// what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const { r } = vi.hoisted(() => ({ r: {} as Record<string, ReturnType<typeof import('vitest').vi.fn>> }))
vi.mock('@/services/visual/ThreeShaderRenderer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const T = await import('three')
  let n = 0
  Object.assign(r, {
    compileShader: vi.fn(() => ({ material: { dispose: vi.fn() }, uniforms: {} })),
    setTime: vi.fn(),
    createTexture: vi.fn((src: unknown) => new T.Texture(src as HTMLCanvasElement)),
    updateTexture: vi.fn(),
    deleteRenderTarget: vi.fn(),
    // Each render's texture is named after its slot and the frame it holds.
    render: vi.fn((_m: unknown, _u: unknown, id: string) => { const t = new T.Texture(); t.name = `${id}@${n++}`; return t }),
    reset: () => { n = 0 },
  })
  return { ...actual, getThreeShaderRenderer: () => r, peekThreeShaderRenderer: () => r }
})

import spec from '@latch/engine-ts/nodes/visual/frame-delay'
import { maxDelayFrames, ringStep, scaledSize, DELAY_MEMORY_BUDGET } from '@latch/engine-ts/nodes/visual/frame-delay/logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { disposeAllVisualNodes, shaderCacheKeyOwned } from '@latch/engine-ts/shared/visual/shared'

function canvas(w = 400, h = 200) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

beforeEach(() => {
  resetNodeState()
  disposeAllVisualNodes()
  for (const fn of Object.values(r)) fn.mockClear?.()
  ;(r.reset as unknown as () => void)()
})

describe('frame-delay logic', () => {
  it('scales the ring resolution', () => {
    expect(scaledSize(1920, 1080, 'full')).toEqual({ w: 1920, h: 1080 })
    expect(scaledSize(1920, 1080, 'half')).toEqual({ w: 960, h: 540 })
    expect(scaledSize(1920, 1080, 'quarter')).toEqual({ w: 480, h: 270 })
  })

  it('caps the delay to the 256 MB budget (1080p ≈ 8.3 MB a frame)', () => {
    expect(DELAY_MEMORY_BUDGET).toBe(256 * 1024 * 1024)
    expect(maxDelayFrames(1920, 1080)).toBe(31) // 32 frames fit; one slot is the frame being written
    expect(maxDelayFrames(960, 540)).toBe(128)
    expect(maxDelayFrames(1, 1)).toBeGreaterThan(1000)
    expect(maxDelayFrames(100000, 100000)).toBe(1)
  })

  it('walks the ring: delay grows until it fills, then reads `frames` back', () => {
    const steps = [0, 1, 2, 3, 4, 5].map((n) => ringStep(n, 3))
    expect(steps.map((s) => s.write)).toEqual([0, 1, 2, 3, 0, 1])
    expect(steps.map((s) => s.delay)).toEqual([0, 1, 2, 3, 3, 3])
    expect(steps.map((s) => s.read)).toEqual([0, 0, 0, 0, 1, 2])
  })
})

describe('frame-delay (Frame Delay)', () => {
  it('shows the frame from `frames` ago, at half resolution by default', async () => {
    const src = canvas()
    const frames = Array.from({ length: 6 }, () => ({ inputs: { source: src }, controls: { frames: 3 } }))
    const outs = await runFrames(spec, frames, 'fd1')
    expect(r.render.mock.calls.map((c) => c[2])).toEqual(['fd1_r0', 'fd1_r1', 'fd1_r2', 'fd1_r3', 'fd1_r0', 'fd1_r1'])
    expect(r.render.mock.calls[0].slice(3)).toEqual([200, 100])
    expect(outs.map((o) => o.get('delay'))).toEqual([0, 1, 2, 3, 3, 3])
    // Frame 5 (index 5) shows what was written at frame 2.
    expect((outs[5].get('texture') as { name: string }).name).toBe('fd1_r2@2')
  })

  it('caps the delay by memory and reports the delay it used', async () => {
    const [out] = await runFrames(spec, [{ inputs: { source: canvas(8000, 8000) }, controls: { frames: 600, resolution: 'full' } }], 'fd2')
    expect(out.get('delay')).toBe(0)
    const s = ringStep(0, maxDelayFrames(8000, 8000))
    expect(s.slots).toBe(maxDelayFrames(8000, 8000) + 1)
  })

  it('a shorter delay frees the slots it no longer needs, and starts over', async () => {
    const src = canvas()
    await runFrames(spec, [
      ...Array.from({ length: 5 }, () => ({ inputs: { source: src }, controls: { frames: 4 } })),
      { inputs: { source: src }, controls: { frames: 1 } },
    ], 'fd3')
    expect(r.deleteRenderTarget.mock.calls.map((c) => c[0])).toEqual(['fd3_r2', 'fd3_r3', 'fd3_r4'])
    expect(r.render.mock.calls.at(-1)![2]).toBe('fd3_r0')
  })

  it('every slot and the copy material belong to the node (freed on delete)', () => {
    for (const key of ['fd1_r0', 'fd1_r127', 'fd1_copy']) expect(shaderCacheKeyOwned(key, new Set(['fd1']))).toBe(true)
  })
})
