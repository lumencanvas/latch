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

import spec from './node'
import { runNode } from '../../../../../tests/helpers/testNode'
import { BLEND_FRAGMENT_THREE } from '../shared'

const canvas = () => Object.assign(document.createElement('canvas'), { width: 32, height: 16 })

describe('blend modes', () => {
  const modes = (spec.definition.controls.find((c) => c.id === 'mode')!.props!.options as string[])

  it('offers the original five first (saved flows keep their mode) and eight more', () => {
    expect(modes.slice(0, 5)).toEqual(['normal', 'add', 'multiply', 'screen', 'overlay'])
    expect(modes.slice(5)).toEqual(['difference', 'subtract', 'lighten', 'darken', 'soft-light', 'hard-light', 'color-dodge', 'color-burn'])
  })

  it('passes each mode to the shader as its index', async () => {
    for (const [i, mode] of modes.entries()) {
      await runNode(spec, { inputs: { a: canvas(), b: canvas() }, controls: { mode, mix: 1 } })
      expect(uniforms.u_mode.value, mode).toBe(i)
    }
  })

  it('the shader handles every index up to colour burn', () => {
    expect(BLEND_FRAGMENT_THREE).toContain('u_mode >= 5 && u_mode <= 12')
  })
})
