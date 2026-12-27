import { describe, it, expect, vi } from 'vitest'

const { uniforms } = vi.hoisted(() => ({ uniforms: {} as Record<string, { value: unknown }> }))
vi.mock('@/services/visual/ThreeShaderRenderer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const T = await import('three')
  for (const n of ['u_mix', 'u_mode', 'u_texture0', 'u_texture1']) uniforms[n] = { value: null }
  const r = {
    getEffectShader: vi.fn(() => ({ material: {}, uniforms })),
    compileEffectShader: vi.fn(),
    createTexture: vi.fn((src: unknown) => new T.Texture(src as HTMLCanvasElement)),
    updateTexture: vi.fn(),
    render: vi.fn(() => new T.Texture()),
  }
  return { ...actual, getThreeShaderRenderer: () => r }
})

import spec from '@latch/engine-ts/nodes/visual/blend'
import { runNode } from '../../../../../tests/helpers/testNode'
import { BLEND_FRAGMENT_THREE } from '@latch/engine-ts/shared/visual/shared'

const canvas = () => Object.assign(document.createElement('canvas'), { width: 32, height: 16 })

describe('blend modes', () => {
  const modes = (spec.definition.controls.find((c) => c.id === 'mode')!.props!.options as string[])

  it('offers the original five first (saved flows keep their mode), then the rest', () => {
    expect(modes.slice(0, 5)).toEqual(['normal', 'add', 'multiply', 'screen', 'overlay'])
    expect(modes.slice(5)).toEqual(['difference', 'subtract', 'lighten', 'darken', 'soft-light', 'hard-light', 'color-dodge', 'color-burn', 'over'])
  })

  it('passes each mode to the shader as its index', async () => {
    for (const [i, mode] of modes.entries()) {
      await runNode(spec, { inputs: { a: canvas(), b: canvas() }, controls: { mode, mix: 1 } })
      expect(uniforms.u_mode.value, mode).toBe(i)
    }
  })

  it('the shader handles every index up to colour burn, and over', () => {
    expect(BLEND_FRAGMENT_THREE).toContain('u_mode >= 5 && u_mode <= 12')
    expect(BLEND_FRAGMENT_THREE).toContain('u_mode == 13')
  })

  it("over lays B on A by B's alpha, Mix fading it", () => {
    // The shader's arithmetic, run here on two pixels (GLSL can't run in the test environment).
    const body = /u_mode == 13\) \{([\s\S]*?)\n {2}\} else/.exec(BLEND_FRAGMENT_THREE)![1]
    const js = body
      .replace(/\/\/.*$/gm, '')
      .replace(/float (\w+)/g, 'const $1')
      .replace(/result = vec4\(\(b\.rgb \* t \+ a\.rgb \* a\.a \* \(1\.0 - t\)\) \/ max\(outA, 0\.0001\), outA\);/, 'return [0, 1, 2].map((i) => (b[i] * t + a[i] * a[3] * (1.0 - t)) / Math.max(outA, 0.0001)).concat(outA)')
      .replace(/b\.a/g, 'b[3]')
      .replace(/a\.a/g, 'a[3]')
    const over = new Function('a', 'b', 'u_mix', js) as (a: number[], b: number[], m: number) => number[]
    const bg = [0, 0, 1, 1]
    expect(over(bg, [1, 0, 0, 1], 1)).toEqual([1, 0, 0, 1]) // opaque B covers A
    expect(over(bg, [1, 0, 0, 0], 1)).toEqual([0, 0, 1, 1]) // transparent B shows A
    expect(over(bg, [1, 0, 0, 0.5], 1)).toEqual([0.5, 0, 0.5, 1]) // half and half
    expect(over(bg, [1, 0, 0, 1], 0.25)).toEqual([0.25, 0, 0.75, 1]) // Mix fades B
    expect(over([0, 0, 0, 0], [0, 1, 0, 0.5], 1)).toEqual([0, 1, 0, 0.5]) // on nothing, B as it is
  })
})
