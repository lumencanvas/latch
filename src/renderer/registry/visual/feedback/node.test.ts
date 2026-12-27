import { describe, it, expect, beforeEach, vi } from 'vitest'

// Its renderer is a mock of its own, not the scripted one: the stories in node.vectors.ts are
// what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

// No WebGL in tests: a stub renderer that names each rendered texture after its render id.
const { r } = vi.hoisted(() => ({ r: {} as Record<string, ReturnType<typeof import('vitest').vi.fn>> }))
vi.mock('@/services/visual/ThreeShaderRenderer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const T = await import('three')
  Object.assign(r, {
    compileShader: vi.fn(() => ({ material: { dispose: vi.fn() }, uniforms: {} })),
    setTime: vi.fn(),
    createTexture: vi.fn((src: unknown) => { const t = new T.Texture(src as HTMLCanvasElement); t.name = 'source'; return t }),
    updateTexture: vi.fn(),
    deleteRenderTarget: vi.fn(),
    render: vi.fn((_m: unknown, _u: unknown, id: string) => { const t = new T.Texture(); t.name = id; return t }),
  })
  return { ...actual, getThreeShaderRenderer: () => r, peekThreeShaderRenderer: () => r }
})

import spec from '@latch/engine-ts/nodes/visual/feedback'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { disposeAllVisualNodes, shaderCacheKeyOwned } from '@latch/engine-ts/shared/visual/shared'

function canvas(w = 200, h = 100) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
type U = { name: string; value: { name?: string } | null }
const channel1 = (call: unknown[]) => ((call[1] as U[]).find((u) => u.name === 'iChannel1')?.value?.name ?? null)

beforeEach(() => {
  resetNodeState()
  disposeAllVisualNodes()
  for (const fn of Object.values(r)) fn.mockClear()
})

describe('feedback (Feedback FX)', () => {
  it('alternates two targets, each frame reading the one it did not render into', async () => {
    const src = canvas()
    const outs = await runFrames(spec, [{ inputs: { source: src } }, { inputs: { source: src } }, { inputs: { source: src } }], 'fb1')
    expect(r.render.mock.calls.map((c) => c[2])).toEqual(['fb1_a', 'fb1_b', 'fb1_a'])
    expect(r.render.mock.calls.map(channel1)).toEqual([null, 'fb1_a', 'fb1_b'])
    expect((outs[2].get('texture') as { name: string }).name).toBe('fb1_a')
    expect(r.render.mock.calls[0].slice(3)).toEqual([200, 100]) // at the source's size
  })

  it('defaults show trails at once (Amount 0.9, Zoom 1.01) and controls reach the shader', async () => {
    await runFrames(spec, [{ inputs: { source: canvas() }, controls: { u_mode: 'add' } }], 'fb2')
    const uniforms = r.render.mock.calls[0][1] as { name: string; value: unknown }[]
    expect(uniforms).toContainEqual({ name: 'u_amount', type: 'float', value: 0.9 })
    expect(uniforms).toContainEqual({ name: 'u_zoom', type: 'float', value: 1.01 })
    expect(uniforms).toContainEqual({ name: 'u_mode', type: 'int', value: 1 })
  })

  it('Reset and a resize clear the trail', async () => {
    const small = canvas(200, 100)
    await runFrames(spec, [
      { inputs: { source: small } },
      { inputs: { source: small, reset: 1 } },
      { inputs: { source: small, reset: 0 } },
      { inputs: { source: canvas(320, 180) } },
    ], 'fb3')
    expect(r.render.mock.calls.map(channel1)).toEqual([null, null, 'fb3_b', null])
  })

  it('outputs nothing without a source, and explains an unsupported one', async () => {
    const [none, bad] = await runFrames(spec, [{ inputs: {} }, { inputs: { source: { not: 'a texture' } } }], 'fb4')
    expect(none.get('texture')).toBeNull()
    expect(none.get('_error')).toBeNull()
    expect(bad.get('_error')).toMatch(/Unsupported source/)
    expect(r.render).not.toHaveBeenCalled()
  })

  it('both targets belong to the node, so deleting it frees them (E0 prefix rule)', () => {
    expect(shaderCacheKeyOwned('fb1_a', new Set(['fb1']))).toBe(true)
    expect(shaderCacheKeyOwned('fb1_b', new Set(['fb1']))).toBe(true)
    expect(shaderCacheKeyOwned('fb1_a', new Set(['other']))).toBe(false)
  })
})
