/**
 * Shader against a stand-in renderer: what it compiles, with which uniforms and values, and what
 * it asks the engine to store (the preset's code and ports). `frame` applies those updates to the
 * node's data as the engine does.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Its renderer is a mock of its own, not the scripted one: the stories in node.vectors.ts are
// what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

type Uniform = { name: string; type: string; value: unknown }
type Material = {
  code: string
  uniforms: string[]
  material: { dispose: ReturnType<typeof vi.fn> }
}
const h = vi.hoisted(() => ({
  compiled: [] as Material[],
  renders: [] as Uniform[][],
  broken: (code: string) => code.includes('BROKEN'),
}))
vi.mock('@/services/visual/ThreeShaderRenderer', async (orig) => {
  const renderer = {
    compileShader: (code: string, _v: unknown, _st: boolean, defs: Array<{ name: string }>) => {
      if (h.broken(code)) return { error: "ERROR: 0:3: 'BROKEN' : undeclared identifier" }
      const m = { code, uniforms: defs.map((d) => d.name), material: { dispose: vi.fn() } }
      h.compiled.push(m)
      return m
    },
    setTime: () => {},
    render: (_m: unknown, uniforms: Uniform[]) => {
      h.renders.push(uniforms)
      return 'rendered'
    },
  }
  // Anything else Stop's clean-up asks of it does nothing.
  const any = new Proxy(renderer, { get: (t, p) => (p in t ? t[p as keyof typeof t] : () => {}) })
  return {
    ...(await orig<typeof import('@/services/visual/ThreeShaderRenderer')>()),
    getThreeShaderRenderer: () => any,
    peekThreeShaderRenderer: () => any,
  }
})
vi.mock('@latch/engine-ts/shared/visual/shared', async (orig) => ({
  ...(await orig<typeof import('@latch/engine-ts/shared/visual/shared')>()),
  resolveEffectSource: (_id: string, _r: unknown, input: unknown) =>
    typeof input === 'string' ? { tex: `${input}-tex`, w: 4, h: 4 } : null,
}))

import spec from '@latch/engine-ts/nodes/visual/shader'
import { migrate } from './node'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import { getPresetById, injectUniformDeclarations } from '@/services/visual/ShaderPresets'

const DEFAULT_CODE = spec.definition.controls!.find((c) => c.id === 'code')!.default as string
const plasma = getPresetById('plasma')!
const PLASMA_CODE = injectUniformDeclarations(plasma.fragmentCode, plasma.uniforms)
const CUSTOM = `uniform float u_glow;
uniform vec3 u_tint;
uniform vec4 u_edge;
uniform sampler2D u_image;
void mainImage(out vec4 c, in vec2 p) { c = vec4(u_tint * u_glow, 1.0); }`

let data: Record<string, unknown>
/** One frame; the node's updates (code, ports, marks) land in its data as the engine does it. */
async function frame(inputs: Record<string, unknown> = {}) {
  const out = await runNode(spec, { nodeId: 'sh', controls: { ...data }, inputs })
  if (out.has('_preset_code')) data.code = out.get('_preset_code')
  if (out.has('_dynamicInputs')) data._dynamicInputs = out.get('_dynamicInputs')
  if (out.has('_controlUpdates')) Object.assign(data, out.get('_controlUpdates'))
  return out
}
const lastValue = (name: string) => h.renders.at(-1)!.find((u) => u.name === name)?.value
/** Stop, then Play. */
const restart = () => resetNodeState()

beforeEach(() => {
  resetNodeState()
  h.compiled.length = 0
  h.renders.length = 0
  data = {}
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('shader (Shader): custom code', () => {
  it('compiles its code once and renders it', async () => {
    data = { code: CUSTOM }
    expect((await frame()).get('texture')).toBe('rendered')
    await frame()
    expect(h.compiled).toHaveLength(1)
    expect(h.compiled[0].uniforms).toEqual(['u_glow', 'u_tint', 'u_edge', 'u_image'])
  })

  it('gives each uniform its wired value, else its control, else its default', async () => {
    data = { code: CUSTOM, u_glow: 0.3, u_tint: '#ff8000' }
    await frame({ u_glow: 0.9, u_edge: [0.1, 0.2, 0.3], u_image: 'cam' })
    expect(lastValue('u_glow')).toBe(0.9)
    expect(lastValue('u_tint')).toEqual([1, 128 / 255, 0])
    expect(lastValue('u_edge')).toEqual([0.1, 0.2, 0.3, 1]) // no alpha given: 1
    expect(lastValue('u_image')).toBe('cam-tex')
    await frame()
    expect(lastValue('u_glow')).toBe(0.3)
  })

  it('passes textures on iChannel0–3', async () => {
    data = { code: CUSTOM }
    await frame({ iChannel0: 'a', iChannel3: 'd' })
    expect([lastValue('iChannel0'), lastValue('iChannel1'), lastValue('iChannel3')]).toEqual([
      'a-tex',
      undefined,
      'd-tex',
    ])
  })

  it('says when there is no code, or a heading is chosen', async () => {
    data = { code: '  ' }
    expect((await frame()).get('_error')).toBe('No shader code')
    data = { code: CUSTOM, preset: '--- Effects ---' }
    expect((await frame()).get('_error')).toBe('Select a preset or use custom')
  })

  it('compiles code that fails once, not every frame, and again once it changes', async () => {
    data = { code: 'BROKEN' }
    let out = await frame()
    for (let f = 0; f < 4; f++) out = await frame()
    expect(out.get('_error')).toContain('undeclared identifier')
    const compile = vi.spyOn(
      (await import('@/services/visual/ThreeShaderRenderer')).getThreeShaderRenderer(),
      'compileShader'
    )
    await frame()
    expect(compile).not.toHaveBeenCalled()
    data.code = CUSTOM
    out = await frame()
    expect([compile.mock.calls.length, out.get('_error'), out.get('texture')]).toEqual([
      1,
      null,
      'rendered',
    ])
  })

  it('frees the material of the code it replaces', async () => {
    data = { code: CUSTOM }
    await frame()
    data.code = CUSTOM.replace('1.0', '0.5')
    await frame()
    expect(h.compiled[0].material.dispose).toHaveBeenCalledTimes(1)
    expect(h.compiled[1].material.dispose).not.toHaveBeenCalled()
  })
})

describe('shader (Shader): presets', () => {
  it('loads a chosen preset into Code, with its ports, once', async () => {
    data = { preset: 'plasma' }
    const out = await frame()
    expect(data.code).toBe(PLASMA_CODE)
    expect((out.get('_dynamicInputs') as Array<{ id: string }>).map((p) => p.id)).toEqual(
      plasma.uniforms.map((u) => u.name)
    )
    expect(lastValue('u_scale')).toBe(3) // the preset's default
    expect((await frame()).has('_preset_code')).toBe(false)
  })

  it('keeps edits made after choosing a preset through Stop and Play', async () => {
    data = { preset: 'plasma' }
    await frame()
    data.code = (data.code as string).replace('fragColor', 'fragColor') + '\n// mine'
    await frame()
    restart()
    const out = await frame()
    expect(out.has('_preset_code')).toBe(false)
    expect(data.code).toMatch(/\/\/ mine$/)
    expect(h.compiled.at(-1)!.code).toMatch(/\/\/ mine$/)
  })

  it('a uniform added to a preset’s code gets its value', async () => {
    data = { preset: 'plasma' }
    await frame()
    data.code = `uniform float u_glow;\n${data.code}`
    await frame({ u_glow: 0.7 })
    expect(lastValue('u_glow')).toBe(0.7)
    expect(lastValue('u_scale')).toBe(3) // the preset's own keep its defaults (a guess from the name is 1)
  })

  it('choosing Custom, then the preset again, loads it again', async () => {
    data = { preset: 'plasma' }
    await frame()
    data.code = CUSTOM
    data.preset = 'custom'
    expect((await frame()).has('_preset_code')).toBe(false)
    data.preset = 'plasma'
    await frame()
    expect(data.code).toBe(PLASMA_CODE)
  })
})

describe('shader (Shader): saved before version 2', () => {
  it('keeps a preset’s code that was edited, or loaded', () => {
    expect(migrate({ preset: 'plasma', code: PLASMA_CODE + '\n// mine' }, 1)._presetLoaded).toBe(
      'plasma'
    )
    expect(migrate({ preset: 'plasma', code: PLASMA_CODE }, 1)._presetLoaded).toBe('plasma')
  })

  it('still loads the preset over the starting code, no code, or another preset’s untouched code', () => {
    expect(migrate({ preset: 'plasma', code: DEFAULT_CODE }, 1)).not.toHaveProperty('_presetLoaded')
    expect(migrate({ preset: 'plasma' }, 1)).not.toHaveProperty('_presetLoaded')
    const noise = getPresetById('noise')!
    const noiseCode = injectUniformDeclarations(noise.fragmentCode, noise.uniforms)
    expect(migrate({ preset: 'plasma', code: noiseCode }, 1)).not.toHaveProperty('_presetLoaded')
  })

  it('leaves custom shaders and current data alone', () => {
    const custom = { preset: 'custom', code: CUSTOM }
    expect(migrate(custom, 1)).toBe(custom)
    // Chosen over custom code while stopped, now: Play loads it
    const current = { preset: 'plasma', code: CUSTOM }
    expect(migrate(current, 2)).toBe(current)
  })
})
