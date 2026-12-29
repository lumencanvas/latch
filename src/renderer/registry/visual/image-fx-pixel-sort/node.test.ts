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
    createTexture: vi.fn((src: unknown) => { const t = new T.Texture(src as HTMLCanvasElement); t.name = 'source'; return t }),
    updateTexture: vi.fn(),
    render: vi.fn((_m: unknown, _u: unknown, id: string) => { const t = new T.Texture(); t.name = `${id}#${n++}`; return t }),
  })
  return { ...actual, getThreeShaderRenderer: () => r, peekThreeShaderRenderer: () => r }
})

import spec from '@latch/engine-ts/nodes/visual/image-fx-pixel-sort'
import { describeFxNode } from '../../../../../tests/helpers/fxNodeTest'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { disposeAllVisualNodes } from '@latch/engine-ts/shared/visual/shared'

describeFxNode(spec, 'pixel-sort')

type U = { name: string; value: { name?: string } | number | null }
const input = (call: unknown[]) => ((call[1] as U[]).find((u) => u.name === 'iChannel0')!.value as { name?: string } | null)?.name
const parity = (call: unknown[]) => (call[1] as U[]).filter((u) => u.name === 'u_parity').at(-1)!.value
const canvas = () => Object.assign(document.createElement('canvas'), { width: 400, height: 200 })

beforeEach(() => {
  resetNodeState()
  disposeAllVisualNodes()
  r.render.mockClear()
})

describe('pixel sort steps', () => {
  it('chains the steps through two targets, alternating parity, at half resolution', async () => {
    await runFrames(spec, [{ inputs: { source: canvas() }, controls: { steps: 3 } }], 'ps1')
    const calls = r.render.mock.calls
    expect(calls.map((c) => c[2])).toEqual(['ps1_a', 'ps1_b', 'ps1_a'])
    expect(calls.map(parity)).toEqual([0, 1, 0])
    expect(calls.map((c) => input(c)?.split('#')[0])).toEqual(['source', 'ps1_a', 'ps1_b'])
    expect(calls[0].slice(3)).toEqual([200, 100])
  })

  it('Live starts from the source each frame; Accumulate continues until Reset', async () => {
    const src = canvas()
    await runFrames(spec, [
      { inputs: { source: src }, controls: { steps: 1, mode: 'live' } },
      { inputs: { source: src }, controls: { steps: 1, mode: 'live' } },
      { inputs: { source: src }, controls: { steps: 1, mode: 'accumulate' } },
      { inputs: { source: src, reset: 1 }, controls: { steps: 1, mode: 'accumulate' } },
    ], 'ps2')
    expect(r.render.mock.calls.map((c) => input(c)?.split('#')[0])).toEqual(['source', 'source', 'ps2_b', 'source'])
  })
})
