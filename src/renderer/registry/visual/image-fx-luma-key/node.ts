import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('luma-key')!

const definition: NodeDefinition = {
  id: 'image-fx-luma-key',
  name: 'Luma Key FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Makes dark (or bright) areas transparent so layers show through.',
  icon: 'layers',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'luma key', 'lumakey top', 'key', 'matte', 'transparent', 'alpha', 'jit.lumakey', 'compositing'],
  info: {
    overview:
      'Keys out by brightness: pixels darker than Threshold become transparent (or brighter ones, with Key out bright). Softness feathers the edge. Layer the result over another image with Blend.',
    tips: [
      'Key the black background off a shader so only its shapes sit over the webcam.',
      'For a green screen use Chroma Key FX instead.',
    ],
    pairsWith: ['blend', 'image-fx-chroma-key', 'shader', 'main-output'],
  },
}

const executor = makeImageFxExecutor('luma-key')

export default defineNode({ definition, executor })
