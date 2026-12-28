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
 *
 * Then Shader, run by its own executor: `shader.<case>` (at its own size, 512²) with `.rgba` and
 * `.json` (`{ code, shadertoy, defs, values, samplers }`: the code it compiled, the uniform
 * definitions it compiled with, the material's values after the render, and which picture each
 * sampler read).
 *
 * Then the shaders nodes compile for themselves (`native/defs/node-shaders.json`): `node.<case>`
 * with `.rgba` and `.json` (`{ id, values }`: the node type, and the uniforms as the node sets
 * them, `iChannel0` the first picture).
 */
import * as THREE from 'three'
import { SHADER_PRESETS, getPresetById, injectUniformDeclarations } from '@/services/visual/ShaderPresets'
import { FX_PRESETS } from '@/services/visual/fx'
import { fxUniformValues, glslUniformDefs } from '@/services/visual/fxUniforms'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import shaderSpec from '@latch/engine-ts/nodes/visual/shader'
import { createExecutionContext, type ExecutionContextData } from '@/engine/context'
import {
  BLEND_FRAGMENT_THREE,
  BLUR_FRAGMENT_THREE,
  COLOR_CORRECT_FRAGMENT_THREE,
  DISPLACEMENT_FRAGMENT_THREE,
  TRANSFORM_FRAGMENT_THREE,
  compiledShaderMaterials,
  compileFxMaterial,
} from '@latch/engine-ts/shared/visual/shared'
import type { ThreeShaderUniform } from '@/services/visual/ThreeShaderRenderer'
import type { UniformDefinition } from '@/services/visual/ShaderPresets'
import { PICK, PICK_UNIFORMS } from '@latch/engine-ts/nodes/visual/pixel-at'
import { DOWNSAMPLE } from '@latch/engine-ts/nodes/visual/analyze-image'
import { FRAGMENT as CORNER_PIN, UNIFORMS as CORNER_PIN_UNIFORMS } from '@latch/engine-ts/nodes/projection/corner-pin'
import { FRAGMENT as MESH_WARP, UNIFORMS as MESH_WARP_UNIFORMS } from '@latch/engine-ts/nodes/projection/mesh-warp'
import { invert3, resampleGrid, squareToQuad, type Pt } from '@/services/output/warp'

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

/** Shader's output size: no size given and no `u_texture`, so the renderer's default. */
export const SHADER_SIZE = 512

/** Every type a uniform port takes. */
const SHADER_TYPES = `uniform float u_gain;
uniform int u_steps;
uniform bool u_on;
uniform vec2 u_offset;
uniform vec3 u_tint;
uniform vec4 u_edge;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy + u_offset;
  float s = floor(uv.x * float(u_steps)) / float(u_steps);
  vec3 c = u_tint * s * u_gain;
  if (u_on) c = c.bgr;
  fragColor = vec4(mix(c, u_edge.rgb, step(0.9, uv.y) * u_edge.a), 1.0);
}`

/** Shadertoy mode off and its own main: the raw prefix and its `u_*` names. */
const SHADER_RAW = `void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  gl_FragColor = vec4(uv, 0.5 + 0.5 * sin(u_time * 2.0), 1.0);
}`

/** A sampler uniform beside a channel, each reading its own picture. */
const SHADER_SAMPLERS = `uniform sampler2D u_image;
uniform float u_mixAmount;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 a = texture2D(u_image, uv);
  vec4 b = texture2D(iChannel0, vec2(1.0 - uv.x, uv.y));
  fragColor = mix(a, b, u_mixAmount);
}`

/**
 * Declarations however the lines fall (a tab, two on a line, one over two lines), and a `bvec2`
 * nothing sets (zero in both). Not a comment inside one: the app's check for a declared uniform
 * (`generateUniformDeclarations`) misses it and declares it again, a compile error (native too).
 */
const SHADER_LAYOUT = `uniform\tfloat u_a; uniform float u_b;
uniform vec3
  u_c; // a comment after one is fine
uniform bvec2 u_flags;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  fragColor = vec4(uv.x * u_a, uv.y * u_b, u_c.z + (u_flags.y ? 0.5 : 0.0), 1.0);
}`

/** Its own vertex code: three's matrices and attributes, corners moved in depth (so its varyings are interpolated with perspective), and varyings named in another order by the fragment stage. */
const SHADER_VERTEX = `uniform float iTime;
varying vec2 vUv;
varying vec3 vPlace;
varying float vWave[2];
void main() {
  vUv = uv;
  vPlace = normalMatrix * normal + position;
  vWave[0] = sin(iTime * 3.0 + position.x);
  vWave[1] = float(gl_VertexID) / 3.0;
  vec3 p = position * vec3(0.8, 0.7, 1.0);
  p.xy += 0.1 * vWave[0];
  vec4 at = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  gl_Position = at * (1.0 + 0.6 * uv.x);
}`
const SHADER_VERTEX_MAIN = `varying float vWave[2];
varying vec3 vPlace;
varying vec2 vNotRead;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  fragColor = vec4(uv, 0.5 + 0.25 * vPlace.x * vWave[0], 0.4 + 0.6 * vWave[1]);
}`

/** A picture read in the vertex stage, by a uniform both stages have. */
const SHADER_VERTEX_MAP = `uniform sampler2D u_image;
uniform float u_push;
varying vec2 vUv;
varying vec3 vColor;
void main() {
  vUv = uv;
  vColor = texture2D(u_image, uv * 0.8 + 0.1).rgb;
  gl_Position = vec4(position.xy * (1.0 - u_push * vColor.r), 0.0, 1.0);
}`
const SHADER_VERTEX_MAP_MAIN = `uniform sampler2D u_image;
uniform float u_push;
varying vec3 vColor;
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture2D(u_image, fragCoord / iResolution.xy);
  fragColor = vec4(mix(c.rgb, vColor, u_push), 1.0);
}`

/** One corner pulled across the quad: that triangle faces away, and isn't drawn. */
const SHADER_VERTEX_FOLD = `varying vec2 vUv;
void main() {
  vUv = uv;
  vec2 p = uv.x * (1.0 - uv.y) > 0.5 ? vec2(-0.6, 0.4) : position.xy;
  gl_Position = vec4(p, 0.0, 1.0);
}`

/** Which way the picture faces, and what three's fragment prefix gives. */
const SHADER_FACING = `void main() {
  gl_FragDepthEXT = 0.25;
  float near = isOrthographic ? cameraPosition.z : 0.0;
  gl_FragColor = vec4(gl_FrontFacing ? 0.8 : 0.2, near * 0.5, -viewMatrix[3].z * vUv.x, 1.0)
    * vec4(vec3(texture2DLodEXT(iChannel0, vUv, 0.0).a), 1.0);
}`

/** Shader's cases: `[case, controls, samplers]`, a sampler input given the picture named. */
function shaderCases(): [string, Record<string, unknown>, Record<string, string>][] {
  const starting = shaderSpec.definition.controls!.find((c) => c.id === 'code')!.default as string
  return [
    ['starting', { code: starting }, {}],
    ['plasma', { preset: 'plasma', code: starting }, {}],
    ['types', { code: SHADER_TYPES, u_gain: 0.8, u_steps: 4, u_on: true, u_offset: [0.1, -0.2], u_tint: '#ff8040', u_edge: [0.2, 0.4, 0.6, 0.5] }, {}],
    ['raw', { code: SHADER_RAW, shadertoy: false }, {}],
    ['no-main', { code: starting, shadertoy: false }, {}],
    ['samplers', { code: SHADER_SAMPLERS, u_mixAmount: 0.35 }, { u_image: 'input', iChannel0: 'input2' }],
    ['layout', { code: SHADER_LAYOUT, u_a: 0.9, u_b: 0.6, u_c: [0.1, 0.2, 0.3] }, {}],
    ['vertex', { code: SHADER_VERTEX_MAIN, vertexCode: SHADER_VERTEX }, {}],
    ['vertex-map', { code: SHADER_VERTEX_MAP_MAIN, vertexCode: SHADER_VERTEX_MAP, u_push: 0.4 }, { u_image: 'input' }],
    ['vertex-fold', { code: starting, vertexCode: SHADER_VERTEX_FOLD }, {}],
    ['facing', { code: SHADER_FACING, shadertoy: false }, {}],
  ]
}

/** The nodes' own shaders under the values their nodes set: `[case, node type, code, uniforms, values]`. */
function nodeShaderCases(): [string, string, string, UniformDefinition[], ThreeShaderUniform[]][] {
  const corners: Pt[] = [[0.1, 0.05], [0.95, 0.12], [0.8, 0.9], [0.15, 1]]
  const m = invert3(squareToQuad(corners))!
  const pin = (edit: number, active: number): ThreeShaderUniform[] => [
    { name: 'u_h0', type: 'vec3', value: m.slice(0, 3) },
    { name: 'u_h1', type: 'vec3', value: m.slice(3, 6) },
    { name: 'u_h2', type: 'vec3', value: m.slice(6, 9) },
    ...corners.map((p, i): ThreeShaderUniform => ({ name: `u_c${i}`, type: 'vec2', value: p })),
    { name: 'u_edit', type: 'float', value: edit },
    { name: 'u_active', type: 'float', value: active },
  ]
  const bent = [0, 0, 0.5, 0.1, 1, 0, 0.1, 0.5, 0.55, 0.6, 0.9, 0.5, 0, 1, 0.5, 0.9, 1, 1]
  const warp = (g: number[], n: number, edit: number, active: number): ThreeShaderUniform[] => {
    const packed = new Array<number>(25 * 3).fill(0)
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        packed[(j * 5 + i) * 3] = g[(j * n + i) * 2]
        packed[(j * 5 + i) * 3 + 1] = g[(j * n + i) * 2 + 1]
      }
    }
    return [
      { name: 'u_pts', type: 'vec3[]', value: packed },
      { name: 'u_cols', type: 'float', value: n },
      { name: 'u_rows', type: 'float', value: n },
      { name: 'u_edit', type: 'float', value: edit },
      { name: 'u_active', type: 'float', value: active },
    ]
  }
  return [
    ['corner-pin', 'corner-pin', CORNER_PIN, CORNER_PIN_UNIFORMS, pin(0, -1)],
    ['corner-pin.edit', 'corner-pin', CORNER_PIN, CORNER_PIN_UNIFORMS, pin(1, 2)],
    ['mesh-warp', 'mesh-warp', MESH_WARP, MESH_WARP_UNIFORMS, warp(bent, 3, 0, -1)],
    ['mesh-warp.edit', 'mesh-warp', MESH_WARP, MESH_WARP_UNIFORMS, warp(resampleGrid(bent, 3, 3, 4, 4), 4, 1, 5)],
    ['pixel-at', 'pixel-at', PICK, PICK_UNIFORMS, [{ name: 'u_x', type: 'float', value: 0.3 }, { name: 'u_y', type: 'float', value: 0.7 }]],
    ['analyze-image', 'analyze-image', DOWNSAMPLE, [], []],
  ]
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
  const read = (id: string, w = WIDTH, h = HEIGHT) => {
    const px = new Uint8Array(w * h * 4)
    webgl.readRenderTargetPixels(r.getRenderTarget(id, w, h)!, 0, 0, w, h, px)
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

  for (const [name, controls, samplers] of shaderCases()) {
    const nodeId = `__px_shader.${name}`
    const data = {
      nodeId,
      inputs: new Map(Object.entries(samplers).map(([k, v]) => [k, pictures[v]])),
      controls: new Map(Object.entries(controls)),
      definition: shaderSpec.definition,
      deltaTime: 0,
      totalTime: TIME,
      frameCount: 0,
    } as unknown as ExecutionContextData
    const out = (await shaderSpec.executor(createExecutionContext(data))) as Map<string, unknown>
    const material = compiledShaderMaterials.get(nodeId)
    if (!material || !out.get('texture')) {
      report[`shader.${name}`] = String(out.get('_error'))
      continue
    }
    const values: Record<string, unknown> = {}
    for (const [k, u] of Object.entries(material.uniforms ?? {})) {
      const v = plain((u as { value: unknown }).value)
      if (v !== undefined) values[k] = v
    }
    const defs = (out.get('_detectedUniforms') as Array<{ name: string; type: string; default: unknown; count?: number }>).map((d) => ({
      name: d.name,
      type: d.type,
      default: d.default,
      count: d.count,
    }))
    const code = (out.get('_preset_code') as string | undefined) ?? controls.code
    await put(`shader.${name}.rgba`, read(nodeId, SHADER_SIZE, SHADER_SIZE))
    await put(`shader.${name}.json`, JSON.stringify({ code, vertex: controls.vertexCode, shadertoy: Boolean(controls.shadertoy ?? true), defs, values, samplers }))
    r.deleteRenderTarget(nodeId)
    for (const [k, m] of [...compiledShaderMaterials]) {
      if (k === nodeId || k.startsWith(`${nodeId}_`)) {
        m.material.dispose()
        compiledShaderMaterials.delete(k)
      }
    }
    report[`shader.${name}`] = 'ok'
  }

  for (const [name, id, code, defs, values] of nodeShaderCases()) {
    const nodeId = `__px_node.${name}`
    const material = compileFxMaterial(nodeId, code, defs)
    if ('error' in material) {
      report[`node.${name}`] = material.error
      continue
    }
    r.render(material, [...values, { name: 'iChannel0', type: 'sampler2D', value: src }], nodeId, WIDTH, HEIGHT)
    await put(`node.${name}.rgba`, read(nodeId))
    await put(`node.${name}.json`, JSON.stringify({ id, values }))
    r.deleteRenderTarget(nodeId)
    material.material.dispose()
    compiledShaderMaterials.delete(nodeId)
    report[`node.${name}`] = 'ok'
  }

  r.deleteRenderTarget('__px_src')
  r.deleteRenderTarget('__px_src2')
  copier.material.dispose()
  image.dispose()
  image2.dispose()
  return report
}
