import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('threshold')!

const definition: NodeDefinition = {
  id: 'image-fx-threshold',
  name: 'Threshold FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Splits the image into bright and dark on the GPU, with an adjustable soft edge.',
  icon: 'contrast',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'threshold', 'threshold top', 'binarize', 'mask', 'black and white', 'matte', 'jit.op', 'cv'],
  info: {
    overview:
      'Turns pixels brighter than Threshold white and the rest black, with Softness blurring the boundary. Keep colour shows the original colours in the bright areas instead of white. It runs on the GPU every frame; use CV Threshold when you need OpenCV\'s exact methods.',
    tips: [
      'Feed the result into Blend as a mask, or into Blob Track to find shapes.',
      'Wire an LFO into Threshold to sweep a moving contour through the image.',
    ],
    pairsWith: ['webcam', 'blend', 'blob-track', 'cv-threshold'],
  },
}

const executor = makeImageFxExecutor('threshold')

export default defineNode({ definition, executor })
