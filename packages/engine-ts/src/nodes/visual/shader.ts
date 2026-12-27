import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  getPresetById,
  parseUniformsFromCode,
  generateInputsFromUniforms,
  generateControlsFromUniforms,
  injectUniformDeclarations,
  type UniformDefinition,
} from '@/services/visual/ShaderPresets'
import { getThreeShaderRenderer, type ThreeShaderUniform } from '@/services/visual/ThreeShaderRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { compiledShaderMaterials, resolveEffectSource } from '../../shared/visual/shared'
import declaration, { PRESET_LOADED, isPresetId } from '@/registry/visual/shader/node'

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

export default defineNode({ ...declaration, executor })
