import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('mirror')!

const definition: NodeDefinition = {
  id: 'image-fx-mirror',
  name: 'Mirror FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Reflects one half of the image onto the other half, or one quarter onto all four.',
  icon: 'flip-horizontal-2',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'mirror', 'mirror top', 'flip', 'symmetry', 'reflect', 'kaleidoscope', 'jit.dimmap', 'vj'],
  info: {
    overview:
      'Keeps one half (left, right, top or bottom) and mirrors it onto the other, for instant symmetry; Top-left quarter mirrors one corner onto all four.',
    tips: [
      'Mirror a webcam left half for a symmetric face.',
      'For more than four mirrors, use Kaleidoscope FX.',
    ],
    pairsWith: ['webcam', 'image-fx-kaleidoscope', 'image-fx-tile', 'main-output'],
  },
}

const executor = makeImageFxExecutor('mirror')

export default defineNode({ definition, executor })
