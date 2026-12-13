/**
 * The browser half of the native renderer's pixel check (docs/agents/plans/N4_GRAPHICS_2026-12.md
 * §2): every preset stage rendered by the app's own `ThreeShaderRenderer`, at a fixed time, from a
 * fixed picture, with its default uniforms. Not part of the app or of `vitest`: it needs a real GPU.
 *
 * 1. `node tests/pixels/receiver.mjs native/pixels` (port 5298; writes what the page posts)
 * 2. `npm run dev`, open the app, and in its console:
 *    `(await import('/tests/pixels/chrome.ts')).run()`
 * 3. `cd native && LATCH_PIXELS=$PWD/pixels cargo test -p latch-gfx --features gpu --test pixels`
 *
 * Stage `<preset>.<i>` is `native/defs/presets.json`'s preset `<preset>`, stage i (its passes, then
 * the final one). Each gets `<stage>.rgba` (RGBA8, rows bottom first, as `readPixels` gives them)
 * and `<stage>.json` (every uniform value the render used, textures left out).
 *
 * Then the effect materials (`native/defs/effects.json`), each under a few settings: `effect.<case>`
 * with `.rgba` and `.json` (`{ key, uniforms }`, a sampler's value the name of the picture it
 * read: `input` or `input2`, a second picture so Blend's modes and Displacement's channels show).
 */
import * as THREE from 'three'
import { SHADER_PRESETS, getPresetById, injectUniformDeclarations } from '@/services/visual/ShaderPresets'
import { FX_PRESETS } from '@/services/visual/fx'
import { fxUniformValues, glslUniformDefs } from '@/services/visual/fxUniforms'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import {
  BLEND_FRAGMENT_THREE,
  BLUR_FRAGMENT_THREE,
  COLOR_CORRECT_FRAGMENT_THREE,
  DISPLACEMENT_FRAGMENT_THREE,
  TRANSFORM_FRAGMENT_THREE,
} from '@/registry/visual/shared'

/** Not square and not a multiple of 64 wide, so a transposed or row-padded read shows. */
export const WIDTH = 250
export const HEIGHT = 140
export const TIME = 1.25

/** A diagonal gradient under a checkerboard: every flip, shift and channel swap shows. */
function picture(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  const grad = g.createLinearGradient(0, 0, w, h)
  grad.addColorStop(0, '#ff0066')
  grad.addColorStop(0.5, '#22ccff')
  grad.addColorStop(1, '#ffee00')
  g.fillStyle = grad
  g.fillRect(0, 0, w, h)
  g.fillStyle = '#000'
  for (let x = 0; x < w; x += 32) for (let y = (x / 32) % 2 ? 0 : 16; y < h; y += 32) g.fillRect(x, y, 16, 16)
  // One corner marked apart from the rest, so an upside-down picture can't pass for itself.
  g.fillStyle = '#fff'
  g.fillRect(0, 0, 24, 12)
  return c
}

/** A second picture, unlike the first: rings from off centre, in other colours. */
function picture2(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(w * 0.3, h * 0.6, 2, w * 0.3, h * 0.6, w * 0.8)
  for (let i = 0; i <= 8; i++) grad.addColorStop(i / 8, i % 2 ? '#3355ff' : '#ffaa22')
  g.fillStyle = grad
  g.fillRect(0, 0, w, h)
  return c
}

const EFFECTS: Record<string, string> = {
  _blend: BLEND_FRAGMENT_THREE,
  _blur: BLUR_FRAGMENT_THREE,
  _color_correct: COLOR_CORRECT_FRAGMENT_THREE,
  _displacement: DISPLACEMENT_FRAGMENT_THREE,
  _transform2d: TRANSFORM_FRAGMENT_THREE,
}

/** Each effect under the settings its node gives it: `[case, key, uniforms]`. */
function effectCases(): [string, string, Record<string, unknown>][] {
  const out: [string, string, Record<string, unknown>][] = []
  for (const d of [0, 1]) out.push([`blur.${d}`, '_blur', { u_texture: 'input', u_resolution: [WIDTH, HEIGHT], u_radius: 5, u_direction: d }])
  out.push(['blur.wide', '_blur', { u_texture: 'input', u_resolution: [WIDTH, HEIGHT], u_radius: 23.5, u_direction: 1 }])
  for (let m = 0; m <= 13; m++) out.push([`blend.${m}`, '_blend', { u_texture0: 'input', u_texture1: 'input2', u_mix: 0.6, u_mode: m }])
  out.push(['color-correct', '_color_correct', { u_texture: 'input', u_brightness: 0.1, u_contrast: 1.2, u_saturation: 0.7, u_hue: 0.15, u_gamma: 1.3 }])
  out.push(['color-correct.flat', '_color_correct', { u_texture: 'input', u_brightness: -0.2, u_contrast: 0.5, u_saturation: 0, u_hue: -0.4, u_gamma: 0.6 }])
  for (let c = 0; c <= 4; c++) out.push([`displacement.${c}`, '_displacement', { u_texture: 'input', u_displacement: 'input2', u_strength: 0.08, u_channel: c }])
  out.push(['transform', '_transform2d', { u_texture: 'input', u_translate: [0.1, -0.05], u_rotate: 0.4, u_scale: [1.3, 0.8], u_pivot: [0.4, 0.6] }])
  out.push(['transform.shrink', '_transform2d', { u_texture: 'input', u_translate: [0, 0], u_rotate: -2, u_scale: [0.5, 0.5], u_pivot: [0.5, 0.5] }])
  return out
}

/** A uniform's value as plain numbers (three's Color and Vector*), or undefined for a texture. */
function plain(v: unknown): unknown {
  const o = v as { isTexture?: boolean; isColor?: boolean; isVector2?: boolean; isVector3?: boolean; isVector4?: boolean; toArray?: () => number[]; r?: number; g?: number; b?: number }
  if (v == null || o.isTexture) return undefined
  if (o.isColor) return [o.r, o.g, o.b]
  if (o.isVector2 || o.isVector3 || o.isVector4) return o.toArray!()
  if (Array.isArray(v)) return v.flatMap((x) => (typeof x === 'object' ? (plain(x) as number[]) : [x]))
  return v
}

export async function run(url = 'http://127.0.0.1:5298'): Promise<Record<string, string>> {
  const put = async (name: string, body: BodyInit) => {
    const res = await fetch(`${url}/put?name=${encodeURIComponent(name)}`, { method: 'POST', body })
    if (!res.ok) throw new Error(`receiver: ${name}: ${res.status}`)
  }
  const r = getThreeShaderRenderer()
  const webgl = (r as unknown as { renderer: THREE.WebGLRenderer }).renderer
  const read = (id: string) => {
    const px = new Uint8Array(WIDTH * HEIGHT * 4)
    webgl.readRenderTargetPixels(r.getRenderTarget(id, WIDTH, HEIGHT)!, 0, 0, WIDTH, HEIGHT, px)
    return px
  }
  r.setTime(TIME)

  // The input, copied into a render target first: what a stage samples is what was read back.
  const image = r.createTexture(picture(WIDTH, HEIGHT))
  const copy = getPresetById('passthrough')!
  const copier = r.compileShader(injectUniformDeclarations(copy.fragmentCode, []), undefined, true, [])
  if ('error' in copier) throw new Error(copier.error)
  const src = r.render(copier, [{ name: 'iChannel0', type: 'sampler2D', value: image }], '__px_src', WIDTH, HEIGHT)!
  await put('input.rgba', read('__px_src'))
  await put('meta.json', JSON.stringify({ width: WIDTH, height: HEIGHT, time: TIME }))

  const report: Record<string, string> = {}
  const ids = [...new Set([...SHADER_PRESETS, ...FX_PRESETS].map((p) => p.id))].sort()
  for (const id of ids) {
    const p = getPresetById(id)!
    const defs = glslUniformDefs(p.uniforms)
    const stages = [...(p.passes ?? []), { fragmentCode: p.fragmentCode }]
    for (let i = 0; i < stages.length; i++) {
      const name = `${id}.${i}`
      const compiled = r.compileShader(injectUniformDeclarations(stages[i].fragmentCode, p.uniforms), undefined, true, defs)
      if ('error' in compiled) {
        report[name] = compiled.error
        continue
      }
      // Every sampler reads the picture, so each stage is checked on its own.
      const tex = (n: string) => ({ name: n, type: 'sampler2D' as const, value: src })
      const samplers = ['iChannel0', 'iChannel1', 'iChannel2', 'iChannel3', ...defs.filter((d) => d.type === 'sampler2D').map((d) => d.name)]
      r.render(compiled, [...fxUniformValues(p.uniforms, () => undefined), ...samplers.map(tex)], `__px_${name}`, WIDTH, HEIGHT)
      const values: Record<string, unknown> = {}
      for (const [k, u] of Object.entries(compiled.uniforms ?? {})) {
        const v = plain((u as { value: unknown }).value)
        if (v !== undefined) values[k] = v
      }
      await put(`${name}.rgba`, read(`__px_${name}`))
      await put(`${name}.json`, JSON.stringify(values))
      r.deleteRenderTarget(`__px_${name}`)
      compiled.material.dispose()
      report[name] = 'ok'
    }
  }

  // The second picture, copied the same way.
  const image2 = r.createTexture(picture2(WIDTH, HEIGHT))
  const src2 = r.render(copier, [{ name: 'iChannel0', type: 'sampler2D', value: image2 }], '__px_src2', WIDTH, HEIGHT)!
  await put('input2.rgba', read('__px_src2'))
  const pictures: Record<string, THREE.Texture> = { input: src, input2: src2 }
  for (const [name, key, uniforms] of effectCases()) {
    // A key of its own, so the app's own materials are left alone.
    const shader = r.compileEffectShader(EFFECTS[key], `__px${key}`)
    if ('error' in shader) {
      report[`effect.${name}`] = shader.error
      continue
    }
    for (const [u, v] of Object.entries(uniforms)) {
      const slot = shader.uniforms![u]
      if (typeof v === 'string') slot.value = pictures[v]
      else if (Array.isArray(v)) (slot.value as THREE.Vector2).set(v[0], v[1])
      else slot.value = v
    }
    r.render(shader, [], `__px_effect.${name}`, WIDTH, HEIGHT)
    await put(`effect.${name}.rgba`, read(`__px_effect.${name}`))
    await put(`effect.${name}.json`, JSON.stringify({ key, uniforms }))
    r.deleteRenderTarget(`__px_effect.${name}`)
    report[`effect.${name}`] = 'ok'
  }

  r.deleteRenderTarget('__px_src')
  r.deleteRenderTarget('__px_src2')
  copier.material.dispose()
  image.dispose()
  image2.dispose()
  return report
}
