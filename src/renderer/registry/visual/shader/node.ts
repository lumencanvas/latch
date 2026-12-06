import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getPresetById, parseUniformsFromCode, generateInputsFromUniforms, generateControlsFromUniforms, injectUniformDeclarations, type UniformDefinition } from '@/services/visual/ShaderPresets'
import { getThreeShaderRenderer, type ThreeShaderUniform } from '@/services/visual/ThreeShaderRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { compiledShaderMaterials, resolveEffectSource } from '../shared'

const definition: NodeDefinition = {
  id: 'shader',
  name: 'Shader',
  version: '3.0.0',
  category: 'visual',
  description: 'Custom GLSL shader with dynamic uniform inputs. Uniforms in your code automatically become input ports.',
  icon: 'code',
  platforms: ['web', 'electron'],
  inputs: [
    // Static texture inputs for Shadertoy compatibility (iChannel0-3)
    { id: 'iChannel0', type: 'texture', label: 'Channel 0' },
    { id: 'iChannel1', type: 'texture', label: 'Channel 1' },
    { id: 'iChannel2', type: 'texture', label: 'Channel 2' },
    { id: 'iChannel3', type: 'texture', label: 'Channel 3' },
    // Note: Additional inputs are dynamically generated from shader uniforms
    // and stored in node.data._dynamicInputs
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    {
      id: 'preset',
      type: 'select',
      label: 'Preset',
      default: 'custom',
      props: {
        options: [
          'custom',
          '--- Generators ---',
          'gradient',
          'noise',
          'plasma',
          'circles',
          'waves',
          'voronoi',
          '--- Effects ---',
          'chromatic-aberration',
          'pixelate',
          'vignette',
          'glitch',
          'edge-detect',
          'kaleidoscope',
          'scanlines',
          'posterize',
          'dither',
          'chroma-key',
          '--- Utility ---',
          'solid-color',
          'uv-debug',
          'passthrough',
          '--- Artistic ---',
          'watercolor',
          'halftone',
        ],
      },
    },
    {
      id: 'code',
      type: 'code',
      label: 'Fragment Shader',
      default: `// Declare uniforms to create input ports:
// uniform float u_brightness;  -> creates a number input
// uniform vec3 u_color;        -> creates a color/data input
// uniform sampler2D u_image;   -> creates a texture input

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec3 col = 0.5 + 0.5 * cos(iTime + uv.xyx + vec3(0, 2, 4));
  fragColor = vec4(col, 1.0);
}`,
    },
    {
      id: 'vertexCode',
      type: 'code',
      label: 'Vertex Shader (optional)',
      default: '',
    },
    { id: 'shadertoy', type: 'toggle', label: 'Shadertoy Mode', default: true },
    // Note: Additional controls for uniforms are dynamically generated
    // and stored in node.data._dynamicControls
  ],
  tags: ['shader', 'glsl', 'fragment', 'generator', 'procedural', 'noise', 'plasma', 'glitch', 'kaleidoscope', 'voronoi', 'chromatic aberration', 'pixelate', 'effect', 'shadertoy'],
  info: {
    overview: 'Runs custom GLSL fragment shaders with automatic uniform detection. Declared uniforms become input ports so other nodes can feed values into the shader. Includes Shadertoy compatibility mode and a library of built-in presets for common effects and generators.',
    tips: [
      'Start with a preset and modify the code to learn how the uniform-to-port system works.',
      'Disable Shadertoy mode if you want to write standard WebGL shaders with your own varying setup.',
      'iChannel0 to iChannel3 are always available, and iMouse follows a drag on Main Output\'s preview (Shadertoy\'s format).',
      'Connect a time node to a float uniform for animations that stay in sync with the rest of your flow.',
    ],
    pairsWith: ['time', 'lfo', 'webcam', 'blend', 'texture-display'],
  },
}

/**
 * Which preset's code is in Code, kept in the node's data. It used to be runtime state, which Stop
 * clears, so every Play loaded the preset again over any edit made to its code since.
 */
const PRESET_LOADED = '_presetLoaded'

const DEFAULT_CODE = definition.controls!.find((c) => c.id === 'code')!.default as string

/** A preset id that names a preset (not Custom, not a heading). */
const isPresetId = (v: unknown): v is string => typeof v === 'string' && v !== 'custom' && !v.startsWith('---')

/** The code a preset puts in Code. */
function presetCode(id: string): string | null {
  const p = getPresetById(id)
  return p ? injectUniformDeclarations(p.fragmentCode, p.uniforms) : null
}

/**
 * Version 2: the loaded preset is recorded with the node. A saved node whose code is its own (the
 * preset's, or edited since) is marked as loaded, so the edits survive; one whose code is the
 * starting code, or another preset's untouched, still loads its preset on Play.
 */
export function migrate(data: Record<string, unknown>, from: number): Record<string, unknown> {
  if (from >= 2 || !isPresetId(data.preset) || PRESET_LOADED in data) return data
  const code = data.code
  if (typeof code !== 'string' || !code.trim() || code === DEFAULT_CODE) return data
  const opts = definition.controls!.find((c) => c.id === 'preset')!.props!.options as string[]
  const anotherPreset = opts.some((id) => isPresetId(id) && id !== data.preset && presetCode(id) === code)
  return anotherPreset ? data : { ...data, [PRESET_LOADED]: data.preset }
}

/**
 * Per node: the uniforms of the code last seen (parsed once per change, not every frame), the
 * compiled material's cache key (its predecessor is freed when the code changes) and the key of
 * code that failed to compile (not tried again every frame).
 */
interface ShaderState {
  code: string | null
  preset: string
  uniforms: UniformDefinition[]
  key: string | null
  failed: { key: string; error: string } | null
}
const shaderStates = defineNodeState<ShaderState>({ label: 'shader' })

/** The code's uniforms; a preset's definition (its default and range) for any it declares the same way. */
function uniformsOf(code: string, preset: ReturnType<typeof getPresetById>): UniformDefinition[] {
  const parsed = parseUniformsFromCode(code)
  if (!preset) return parsed
  const own = parsed.map((u) => preset.uniforms.find((p) => p.name === u.name && glslTypeOf(p) === u.type) ?? u)
  // Ones the code doesn't declare are declared when it compiles, as before.
  return [...own, ...preset.uniforms.filter((p) => !parsed.some((u) => u.name === p.name))]
}
/** The type `parseUniformsFromCode` reads a definition's declaration as. */
const glslTypeOf = (u: UniformDefinition) => (u.type === 'bool' || u.type === 'select' ? 'int' : u.type)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const preset = (ctx.controls.get('preset') as string) ?? 'custom'
  let fragmentCode = (ctx.controls.get('code') as string) ?? ''
  const vertexCode = (ctx.controls.get('vertexCode') as string) ?? ''
  const isShadertoy = (ctx.controls.get('shadertoy') as boolean) ?? true

  const renderer = getThreeShaderRenderer()
  const outputs = new Map<string, unknown>()

  // A preset loads into Code once, when it is chosen; after that Code is the shader, edits and all.
  const loaded = ctx.controls.get(PRESET_LOADED)
  const presetData = isPresetId(preset) ? getPresetById(preset) : undefined
  if (presetData && loaded !== preset) {
    // Uniform declarations go into the stored code, so it is self-contained in the shader editor
    fragmentCode = injectUniformDeclarations(presetData.fragmentCode, presetData.uniforms)
    outputs.set('_preset_code', fragmentCode)
    outputs.set('_preset_uniforms', presetData.uniforms)
    outputs.set('_dynamicInputs', generateInputsFromUniforms(presetData.uniforms))
    outputs.set('_dynamicControls', generateControlsFromUniforms(presetData.uniforms))
    outputs.set('_controlUpdates', { [PRESET_LOADED]: preset })
  } else if (preset === 'custom' && isPresetId(loaded)) {
    // Choosing the preset again later loads it again
    outputs.set('_controlUpdates', { [PRESET_LOADED]: 'custom' })
  }

  // Skip separator options
  if (preset.startsWith('---')) {
    outputs.set('texture', null)
    outputs.set('_error', 'Select a preset or use custom')
    return outputs
  }

  if (!fragmentCode.trim()) {
    outputs.set('texture', null)
    outputs.set('_error', 'No shader code')
    return outputs
  }

  const st = shaderStates.getOrCreate(ctx.nodeId, () => ({ code: null, preset: '', uniforms: [], key: null, failed: null }))
  if (st.code !== fragmentCode || st.preset !== preset) {
    st.code = fragmentCode
    st.preset = preset
    st.uniforms = uniformsOf(fragmentCode, presetData)
  }
  const detectedUniforms = st.uniforms

  // Get or compile shader using Three.js
  const customVertex = vertexCode.trim() ? vertexCode : undefined
  // Use a hash of the full code to avoid cache collisions when code changes after first 100 chars
  // Simple hash function (djb2)
  const hashCode = (str: string): number => {
    let hash = 5381
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) + hash) ^ str.charCodeAt(i)
    }
    return hash >>> 0 // Convert to unsigned 32-bit
  }
  const cacheKey = `${ctx.nodeId}_${hashCode(fragmentCode)}_${customVertex ? hashCode(customVertex) : ''}_${isShadertoy}_${detectedUniforms.length}`

  let shaderMaterial = compiledShaderMaterials.get(cacheKey)
  if (!shaderMaterial) {
    // Code that failed waits for a change: compiling it every frame cost a compile and a console
    // error a frame.
    const result: ReturnType<typeof renderer.compileShader> =
      st.failed?.key === cacheKey
        ? { error: st.failed.error }
        : renderer.compileShader(fragmentCode, customVertex, isShadertoy, detectedUniforms)

    if ('error' in result) {
      st.failed = { key: cacheKey, error: result.error }
      outputs.set('texture', null)
      outputs.set('_error', result.error)
      return outputs
    }

    // The material for the code before this one is done with (each edit used to keep its own
    // until Stop).
    if (st.key && st.key !== cacheKey) {
      compiledShaderMaterials.get(st.key)?.material.dispose()
      compiledShaderMaterials.delete(st.key)
    }
    st.key = cacheKey
    st.failed = null
    shaderMaterial = result
    compiledShaderMaterials.set(cacheKey, shaderMaterial)
    compiledShaderMaterials.set(ctx.nodeId, shaderMaterial)
  }

  // Set time for animation
  renderer.setTime(ctx.totalTime)

  // Build uniforms array from detected uniforms
  const uniforms: ThreeShaderUniform[] = []

  // Process all detected uniforms
  for (const def of detectedUniforms) {
    // Get value from input port first, then control, then default
    const inputVal = ctx.inputs.get(def.name)
    const controlVal = ctx.controls.get(def.name)
    const value = inputVal ?? controlVal ?? def.default

    // Handle different uniform types
    switch (def.type) {
      case 'float':
        uniforms.push({
          name: def.name,
          type: 'float',
          value: Number(value) || 0,
        })
        break

      case 'int':
        uniforms.push({
          name: def.name,
          type: 'int',
          value: Math.round(Number(value)) || 0,
        })
        break

      case 'vec2':
        if (Array.isArray(value)) {
          uniforms.push({
            name: def.name,
            type: 'vec2',
            value: [Number(value[0]) || 0, Number(value[1]) || 0],
          })
        } else {
          uniforms.push({
            name: def.name,
            type: 'vec2',
            value: def.default as number[],
          })
        }
        break

      case 'vec3':
        if (Array.isArray(value)) {
          uniforms.push({
            name: def.name,
            type: 'vec3',
            value: [
              Number(value[0]) || 0,
              Number(value[1]) || 0,
              Number(value[2]) || 0,
            ],
          })
        } else if (typeof value === 'string' && value.startsWith('#')) {
          // Convert hex color to vec3
          const hex = value.slice(1)
          const r = parseInt(hex.substring(0, 2), 16) / 255
          const g = parseInt(hex.substring(2, 4), 16) / 255
          const b = parseInt(hex.substring(4, 6), 16) / 255
          uniforms.push({
            name: def.name,
            type: 'vec3',
            value: [r, g, b],
          })
        } else {
          uniforms.push({
            name: def.name,
            type: 'vec3',
            value: def.default as number[],
          })
        }
        break

      case 'vec4':
        if (Array.isArray(value)) {
          uniforms.push({
            name: def.name,
            type: 'vec4',
            value: [
              Number(value[0]) || 0,
              Number(value[1]) || 0,
              Number(value[2]) || 0,
              // `Number(undefined) ?? 1` is NaN (?? doesn't catch NaN) — default alpha to 1
              Number.isFinite(Number(value[3])) ? Number(value[3]) : 1,
            ],
          })
        } else {
          uniforms.push({
            name: def.name,
            type: 'vec4',
            value: def.default as number[],
          })
        }
        break

      case 'sampler2D':
      case 'samplerCube':
        // Texture uniform - accepts both THREE.Texture and raw WebGLTexture
        // Note: samplerCube treated same as sampler2D for now (cubemaps not fully supported)
        {
          // Canvas/video/WebGL sources resolved like the effect nodes (cached per uniform;
          // video via canvas so it isn't black). A THREE.Texture passes through unchanged.
          const resolved = value ? resolveEffectSource(`${ctx.nodeId}::u_${def.name}`, renderer, value) : null
          if (resolved) {
            uniforms.push({ name: def.name, type: 'sampler2D', value: resolved.tex })
          }
        }
        break
    }
  }

  // Add static texture inputs (iChannel0-3 for Shadertoy compatibility)
  for (let i = 0; i < 4; i++) {
    const textureInput = ctx.inputs.get(`iChannel${i}`)
    if (textureInput) {
      // Only add if not already in uniforms from detected uniforms
      if (!uniforms.some(u => u.name === `iChannel${i}`)) {
        // Same resolution as the effect nodes: canvas sources reuse one cached texture per
        // channel (a new THREE.Texture per frame leaked GPU memory), and video sources go
        // through a canvas (a video-backed texture samples BLACK in this renderer).
        const resolved = resolveEffectSource(`${ctx.nodeId}::ch${i}`, renderer, textureInput)
        if (resolved) {
          uniforms.push({ name: `iChannel${i}`, type: 'sampler2D', value: resolved.tex })
        }
      }
    }
  }

  // Render to per-node render target
  try {
    const texture = renderer.render(shaderMaterial, uniforms, ctx.nodeId)
    outputs.set('texture', texture)
    outputs.set('_error', null)
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Render failed'
    console.error(`[Shader ${ctx.nodeId}] render error:`, msg)
    outputs.set('texture', null)
    outputs.set('_error', msg)
  }

  // Output detected uniforms for debugging/UI
  outputs.set('_detectedUniforms', detectedUniforms)

  return outputs
}

export default defineNode({ definition, executor, version: 2, migrate })
