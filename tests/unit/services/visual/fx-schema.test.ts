import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeContext } from '../../_helpers/executionContext'

// No WebGL in happy-dom: stub the renderer so runImageFx's pass plumbing can be checked.
const { r } = vi.hoisted(() => ({ r: {} as Record<string, ReturnType<typeof import('vitest').vi.fn>> }))
vi.mock('@/services/visual/ThreeShaderRenderer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const T = await import('three')
  Object.assign(r, {
    compileShader: vi.fn(() => ({ material: { dispose: vi.fn() }, uniforms: {} })),
    setTime: vi.fn(),
    createTexture: vi.fn((src: unknown) => {
      const t = new T.Texture(src as HTMLCanvasElement)
      t.name = 'source'
      return t
    }),
    updateTexture: vi.fn(),
    render: vi.fn((_s: unknown, _u: unknown, id: string) => {
      const t = new T.Texture()
      t.name = id
      return t
    }),
  })
  return { ...actual, getThreeShaderRenderer: () => r }
})

import type { ShaderPreset, UniformDefinition } from '@/services/visual/ShaderPresets'
import {
  SHADER_PRESETS, generateControlsFromUniforms, getPresetById, injectUniformDeclarations,
} from '@/services/visual/ShaderPresets'
import { FX_PRESETS } from '@/services/visual/fx'
import { fxUniformValues, glslUniformDefs, parseColor, selectIndex } from '@/services/visual/fxUniforms'
import { disposeAllVisualNodes, runImageFx } from '@latch/engine-ts/shared/visual/shared'

/** E8: select / bool / color[] uniforms, generator presets and multi-pass presets. */

const MODE: UniformDefinition = {
  name: 'u_mode', type: 'select', label: 'Mode', default: 'right',
  options: [{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }, { value: 'quad', label: 'Quad' }],
}
const FLIP: UniformDefinition = { name: 'u_flip', type: 'bool', label: 'Flip', default: false }
const COLORS: UniformDefinition = { name: 'u_colors', type: 'color[]', label: 'Colors', default: ['#000000', '#ff8000'], count: 4 }

describe('fx uniform schema', () => {
  it('stores select option keys and passes their index, tolerating numbers and stale keys', () => {
    expect(selectIndex(MODE, 'quad')).toBe(2)
    expect(selectIndex(MODE, 1.2)).toBe(1)
    expect(selectIndex(MODE, 99)).toBe(2)
    expect(selectIndex(MODE, 'gone')).toBe(1) // falls back to the default
  })

  it('parses #rgb, #rrggbb and arrays', () => {
    expect(parseColor('#f80')).toEqual([1, 0x88 / 255, 0])
    expect(parseColor('#ff8000')).toEqual([1, 0x80 / 255, 0])
    expect(parseColor([0.1, 0.2, 0.3])).toEqual([0.1, 0.2, 0.3])
    expect(parseColor('red')).toBeNull()
  })

  it('declares the GLSL types the shader sees', () => {
    const code = injectUniformDeclarations('void mainImage(out vec4 c, in vec2 p) {}', [MODE, FLIP, COLORS])
    expect(code).toContain('uniform int u_mode;')
    expect(code).toContain('uniform bool u_flip;')
    expect(code).toContain('uniform vec3 u_colors[4];')
    expect(code).toContain('uniform int u_colors_count;')
    expect(glslUniformDefs([MODE, FLIP, COLORS])).toEqual([
      { name: 'u_mode', type: 'int', default: 1 },
      { name: 'u_flip', type: 'bool', default: false },
      { name: 'u_colors', type: 'vec3', count: 4, default: [0, 0, 0, 1, 0x80 / 255, 0, 1, 0x80 / 255, 0, 1, 0x80 / 255, 0] },
      { name: 'u_colors_count', type: 'int', default: 2 },
    ])
  })

  it('marshals node values: wired input over control over default', () => {
    const values = fxUniformValues(
      [MODE, FLIP, COLORS, { name: 'u_amt', type: 'float', label: 'Amount', default: 0.5 }],
      (name) => ({ u_mode: 'left', u_flip: 1, u_colors: ['#fff'] } as Record<string, unknown>)[name],
    )
    expect(values).toEqual([
      { name: 'u_mode', type: 'int', value: 0 },
      { name: 'u_flip', type: 'bool', value: true },
      { name: 'u_colors', type: 'vec3[]', value: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] },
      { name: 'u_colors_count', type: 'int', value: 1 },
      { name: 'u_amt', type: 'float', value: 0.5 },
    ])
  })

  it('generates a select, a toggle and a gradient control', () => {
    const controls = generateControlsFromUniforms([MODE, FLIP, COLORS])
    expect(controls.map((c) => c.type)).toEqual(['select', 'toggle', 'gradient'])
    expect(controls[0]).toMatchObject({ default: 'right', props: { options: MODE.options } })
  })

  it('fx presets have unique ids that do not shadow a built-in preset', () => {
    const ids = [...SHADER_PRESETS, ...FX_PRESETS].map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const p of FX_PRESETS) expect(getPresetById(p.id)).toBe(p)
  })
})

describe('runImageFx: generators and passes', () => {
  beforeEach(() => {
    disposeAllVisualNodes()
    for (const fn of Object.values(r)) fn.mockClear()
  })

  const canvas = () => {
    const c = document.createElement('canvas')
    c.width = 200
    c.height = 100
    return c
  }

  it('renders a generator with no source, at its width/height controls', () => {
    const gen: ShaderPreset = { id: 'g', name: 'G', category: 'generator', description: '', uniforms: [MODE], generator: true, fragmentCode: 'gen' }
    const out = runImageFx(makeContext({}, { width: 320, height: 180, u_mode: 'quad' }, { nodeId: 'gen1' }), gen)
    expect(out.get('_error')).toBeNull()
    expect(r.render).toHaveBeenCalledTimes(1)
    const [, uniforms, id, w, h] = r.render.mock.calls[0]
    expect([id, w, h]).toEqual(['gen1', 320, 180])
    expect(uniforms).toContainEqual({ name: 'u_mode', type: 'int', value: 2 })
    expect(uniforms).toContainEqual({ name: 'iChannel0', type: 'sampler2D', value: null })
  })

  it('chains passes: each reads the previous pass, all see the source, scale sets the size', () => {
    const glow: ShaderPreset = {
      id: 'glow', name: 'Glow', category: 'effect', description: '', uniforms: [],
      passes: [{ fragmentCode: 'bright', scale: 0.5 }, { fragmentCode: 'blur', scale: 0.5 }],
      fragmentCode: 'combine',
    }
    const out = runImageFx(makeContext({ source: canvas() }, {}, { nodeId: 'fx1' }), glow)
    const calls = r.render.mock.calls.map(([, u, id, w, h]) => ({
      id, w, h,
      ch0: (u as { name: string; value: { name?: string } | null }[]).find((x) => x.name === 'iChannel0')?.value?.name,
      ch1: (u as { name: string; value: { name?: string } | null }[]).find((x) => x.name === 'iChannel1')?.value?.name,
    }))
    expect(calls).toEqual([
      { id: 'fx1_p0', w: 100, h: 50, ch0: 'source', ch1: 'source' },
      { id: 'fx1_p1', w: 100, h: 50, ch0: 'fx1_p0', ch1: 'source' },
      { id: 'fx1', w: 200, h: 100, ch0: 'fx1_p1', ch1: 'source' },
    ])
    expect((out.get('texture') as { name: string }).name).toBe('fx1')
    expect(r.compileShader.mock.calls.map((c) => c[0])).toEqual([
      expect.stringContaining('bright'), expect.stringContaining('blur'), expect.stringContaining('combine'),
    ])

    // Materials are cached per pass: the next frame compiles nothing.
    runImageFx(makeContext({ source: canvas() }, {}, { nodeId: 'fx1' }), glow)
    expect(r.compileShader).toHaveBeenCalledTimes(3)
  })

  it('names the failing pass in a compile error', () => {
    r.compileShader.mockImplementationOnce(() => ({ material: { dispose: vi.fn() }, uniforms: {} }))
    r.compileShader.mockImplementationOnce(() => ({ error: 'ERROR: 0:3: bad' }))
    const preset: ShaderPreset = { id: 'x', name: 'X', category: 'effect', description: '', uniforms: [], passes: [{ fragmentCode: 'a' }], fragmentCode: 'b' }
    const out = runImageFx(makeContext({ source: canvas() }, {}, { nodeId: 'fx2' }), preset)
    expect(out.get('_error')).toBe('Pass 2: ERROR: 0:3: bad')
    expect(out.get('texture')).toBeNull()
  })

  it('keeps single-pass effects as they were: one render under the node id, source in iChannel0', () => {
    const out = runImageFx(makeContext({ source: canvas() }, { u_amount: 0.02 }, { nodeId: 'fx3' }), 'chromatic-aberration')
    expect(out.get('_error')).toBeNull()
    expect(r.render).toHaveBeenCalledTimes(1)
    const [, uniforms, id, w, h] = r.render.mock.calls[0]
    expect([id, w, h]).toEqual(['fx3', 200, 100])
    expect(uniforms).toContainEqual({ name: 'u_amount', type: 'float', value: 0.02 })
  })

  it('still needs a source for an effect', () => {
    const out = runImageFx(makeContext({}, {}, { nodeId: 'fx4' }), 'chromatic-aberration')
    expect(out.get('texture')).toBeNull()
    expect(r.render).not.toHaveBeenCalled()
  })
})
