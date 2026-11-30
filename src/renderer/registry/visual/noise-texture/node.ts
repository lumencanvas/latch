import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { GENERATOR_SIZE_CONTROLS, asGenerator, runImageFx } from '../shared'

export const preset = asGenerator(getPresetById('noise')!, 'noise-texture')

const definition: NodeDefinition = {
  id: 'noise-texture',
  name: 'Noise Texture',
  version: '1.0.0',
  category: 'visual',
  description: 'Animated smooth noise, for organic movement, masks and displacement.',
  icon: 'waves',
  platforms: ['web', 'electron'],
  inputs: generateModulationInputs(preset.uniforms),
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    ...generateControlsFromUniforms(preset.uniforms),
    ...GENERATOR_SIZE_CONTROLS,
  ],
  tags: ['noise', 'noise top', 'perlin', 'fbm', 'procedural', 'texture', 'clouds', 'jit.noise', 'generator'],
  info: {
    overview:
      'Draws animated fractal noise: Scale sets the size of the blobs, Octaves adds finer detail, Speed sets how fast it drifts. Use it as a mask, a displacement map, or a living background.',
    tips: [
      'Feed it into Displacement or Normal Map FX for organic surfaces.',
      'Color Map FX turns the grey noise into fire, ice or any palette.',
    ],
    pairsWith: ['displacement', 'image-fx-color-map', 'image-fx-normal-map', 'main-output'],
  },
}

const executor = (ctx: ExecutionContext) => runImageFx(ctx, preset)

export default defineNode({ definition, executor })
