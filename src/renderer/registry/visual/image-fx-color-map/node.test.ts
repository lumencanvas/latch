import { describe, it, expect, vi } from 'vitest'

const { render } = vi.hoisted(() => ({ render: vi.fn() }))
vi.mock('@/services/visual/ThreeShaderRenderer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const T = await import('three')
  render.mockImplementation(() => new T.Texture())
  const r = {
    compileShader: vi.fn(() => ({ material: { dispose: vi.fn() }, uniforms: {} })),
    setTime: vi.fn(),
    createTexture: vi.fn((src: unknown) => new T.Texture(src as HTMLCanvasElement)),
    updateTexture: vi.fn(),
    render,
  }
  return { ...actual, getThreeShaderRenderer: () => r }
})

import spec from '@latch/engine-ts/nodes/visual/image-fx-color-map'
import { describeFxNode } from '../../../../../tests/helpers/fxNodeTest'
import { runNode } from '../../../../../tests/helpers/testNode'

describeFxNode(spec, 'color-map')

describe('Color Map palettes', () => {
  const source = Object.assign(document.createElement('canvas'), { width: 64, height: 32 })
  const colorsSent = () => (render.mock.calls.at(-1)![1] as { name: string; value: unknown }[]).filter((u) => u.name.startsWith('u_colors'))

  it('feeds a named palette into the colour list', async () => {
    await runNode(spec, { inputs: { source }, controls: { palette: 'heat' } })
    const [colors, count] = colorsSent()
    expect(count.value).toBe(4) // heat: black, red, yellow, white
    expect((colors.value as number[]).slice(0, 6)).toEqual([0, 0, 0, 1, 0, 0])
  })

  it('uses the custom gradient when Custom is picked', async () => {
    await runNode(spec, { inputs: { source }, controls: { palette: 'custom', u_colors: ['#ffffff', '#000000'] } })
    const [colors, count] = colorsSent()
    expect(count.value).toBe(2)
    expect((colors.value as number[]).slice(0, 6)).toEqual([1, 1, 1, 0, 0, 0])
  })

  it('shows the gradient editor only for Custom', () => {
    expect(spec.definition.controls.find((c) => c.id === 'u_colors')?.when).toEqual({ palette: 'custom' })
  })
})
