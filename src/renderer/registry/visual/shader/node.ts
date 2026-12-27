import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, injectUniformDeclarations } from '@/services/visual/ShaderPresets'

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
export const PRESET_LOADED = '_presetLoaded'

const DEFAULT_CODE = definition.controls!.find((c) => c.id === 'code')!.default as string

/** A preset id that names a preset (not Custom, not a heading). */
export const isPresetId = (v: unknown): v is string => typeof v === 'string' && v !== 'custom' && !v.startsWith('---')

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

export default defineNode({ definition, version: 2, migrate })
