import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('tilt-shift')!

const definition: NodeDefinition = {
  id: 'image-fx-tilt-shift',
  name: 'Tilt-Shift FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Keeps a horizontal band sharp and blurs above and below, so scenes look like miniatures.',
  icon: 'focus',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'tilt shift', 'miniature', 'depth of field', 'bokeh', 'blur top', 'focus', 'jit.fx', 'photo'],
  info: {
    overview:
      'Blurs more the further a pixel is from the Focus height, keeping a Sharp band in the middle. A touch of extra Saturation completes the toy-model look.',
    tips: [
      'Works best on footage seen from above, like streets or crowds.',
      'Animate Focus height slowly to rack focus up and down the frame.',
    ],
    pairsWith: ['video-player', 'webcam', 'image-fx-levels', 'main-output'],
  },
}

const executor = makeImageFxExecutor('tilt-shift')

export default defineNode({ definition, executor })
