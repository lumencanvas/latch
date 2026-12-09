// @vitest-environment node
// SPIKE (not committed): dump every built-in shader as the renderer wraps it (GLSL ES 1.0), and a
// mechanical conversion to Vulkan GLSL 450 for naga. Writes to $SPIKE_OUT/<id>.frag.
import { it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { SHADER_PRESETS, injectUniformDeclarations, type ShaderPreset } from '@/services/visual/ShaderPresets'

const fx = import.meta.glob('/src/renderer/services/visual/fx/*.ts', { eager: true }) as Record<string, { default?: ShaderPreset }>

const SHADERTOY_PREFIX = `
varying vec2 vUv;
uniform float iTime;
uniform vec2 iResolution;
uniform vec4 iMouse;
uniform int iFrame;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;
`
const SHADERTOY_SUFFIX = `
void main() {
  vec4 fragColor;
  mainImage(fragColor, vUv * iResolution);
  gl_FragColor = fragColor;
}
`
const RAW_PREFIX = `
varying vec2 vUv;
uniform float u_time;
uniform vec2 u_resolution;
uniform vec4 u_mouse;
uniform int u_frame;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;
#define iTime u_time
#define iResolution u_resolution
#define iMouse u_mouse
#define iFrame u_frame
`

/** As ThreeShaderRenderer.compileShader wraps it (the Shader node's default is Shadertoy mode). */
function wrapGLSL1(code: string, uniforms: ShaderPreset['uniforms']): string {
  const withDecls = injectUniformDeclarations(code, uniforms ?? [])
  return /\bvoid\s+main\s*\(/.test(code) ? RAW_PREFIX + withDecls : SHADERTOY_PREFIX + withDecls + SHADERTOY_SUFFIX
}

/**
 * GLSL ES 1.0 → Vulkan GLSL 450, mechanically: loose uniforms into one block, each sampler2D split
 * into texture2D + sampler and rejoined by a macro, varyings to `in`, gl_FragColor to an `out`.
 */
function toVulkan450(src: string): { code: string; notes: string[] } {
  const notes: string[] = []
  const lines = src.split('\n')
  const block: string[] = []
  const samplers: string[] = []
  const body: string[] = []
  for (const raw of lines) {
    const line = raw.trim()
    let m
    if (/^precision\s/.test(line)) continue
    if ((m = line.match(/^varying\s+(\w+)\s+(\w+)\s*;/))) { body.push(`layout(location = 0) in ${m[1]} ${m[2]};`); continue }
    if ((m = line.match(/^uniform\s+(sampler2D|samplerCube)\s+(\w+)\s*;/))) { samplers.push(`${m[1]} ${m[2]}`); continue }
    if ((m = line.match(/^uniform\s+(.+?)\s*;\s*(\/\/.*)?$/))) {
      let decl = m[1]
      if (/^bool\s/.test(decl)) { decl = decl.replace(/^bool\s+(\w+)/, 'int $1_i'); notes.push('bool uniform → int') ; body.push(`#define ${m[1].split(/\s+/)[1]} (${m[1].split(/\s+/)[1]}_i != 0)`) }
      block.push(`  ${decl};`)
      continue
    }
    body.push(raw)
  }
  const head = ['#version 450', 'layout(location = 0) out vec4 latch_FragColor;', '#define gl_FragColor latch_FragColor']
  if (block.length) head.push('layout(set = 0, binding = 0) uniform LatchUniforms {', ...block, '};')
  let binding = 1
  for (const s of samplers) {
    const [type, name] = s.split(' ')
    const tex = type === 'samplerCube' ? 'textureCube' : 'texture2D'
    head.push(`layout(set = 0, binding = ${binding++}) uniform ${tex} ${name}_t;`, `layout(set = 0, binding = ${binding++}) uniform sampler ${name}_s;`, `#define ${name} ${type}(${name}_t, ${name}_s)`)
  }
  // GLSL 1's texture2D()/textureCube() calls are texture() in 450 (texture2D is a type name there).
  const text = body.join('\n').replace(/\btexture(2D|Cube)\s*\(/g, 'texture(')
  return { code: head.join('\n') + '\n' + text, notes }
}

it('dump shaders', () => {
  const out = process.env.SPIKE_OUT ?? '/tmp/shaders'
  fs.mkdirSync(path.join(out, 'glsl1'), { recursive: true })
  fs.mkdirSync(path.join(out, 'vk450'), { recursive: true })
  const presets: ShaderPreset[] = [...SHADER_PRESETS, ...Object.values(fx).map((m) => m.default).filter((p): p is ShaderPreset => !!p?.fragmentCode)]
  const index: Record<string, unknown>[] = []
  for (const p of presets) {
    const stages = [...(p.passes ?? []).map((s, i) => ({ name: `${p.id}.pass${i}`, code: s.fragmentCode })), { name: p.id, code: p.fragmentCode }]
    for (const s of stages) {
      const g1 = wrapGLSL1(s.code, p.uniforms)
      const vk = toVulkan450(g1)
      fs.writeFileSync(path.join(out, 'glsl1', `${s.name}.frag`), g1)
      fs.writeFileSync(path.join(out, 'vk450', `${s.name}.frag`), vk.code)
      index.push({ name: s.name, preset: p.id, category: p.category, lines: s.code.split('\n').length, notes: vk.notes })
    }
  }
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(index, null, 1))
})
