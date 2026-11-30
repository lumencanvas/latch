import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { GENERATOR_SIZE_CONTROLS, asGenerator, runImageFx } from '../shared'

export const preset = asGenerator(getPresetById('gradient')!, 'gradient-texture')

const definition: NodeDefinition = {
  id: 'gradient-texture',
  name: 'Gradient Texture',
  version: '1.0.0',
  category: 'visual',
  description: 'A smooth two-colour gradient at any angle.',
  icon: 'blend',
  platforms: ['web', 'electron'],
  inputs: generateModulationInputs(preset.uniforms),
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    ...generateControlsFromUniforms(preset.uniforms),
    ...GENERATOR_SIZE_CONTROLS,
  ],
  tags: ['gradient', 'ramp', 'ramp top', 'linear gradient', 'background', 'fade', 'texture', 'generator'],
  info: {
    overview:
      'Fills the frame with a linear gradient from Color 1 to Color 2, turned by Angle. A quick background, or a mask to fade between two images with Blend.',
    tips: [
      'Wire a Time node through Wrap into Angle for a slowly turning gradient.',
      'Use it as the B input of Blend in Multiply mode to darken one side of an image.',
    ],
    pairsWith: ['blend', 'image-fx-color-map', 'shader', 'main-output'],
  },
}

const executor = (ctx: ExecutionContext) => runImageFx(ctx, preset)

export default defineNode({ definition, executor })
