import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('levels')!

const definition: NodeDefinition = {
  id: 'image-fx-levels',
  name: 'Levels FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Sets black and white points and gamma, like Levels in a photo editor.',
  icon: 'sliders-horizontal',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'levels', 'level top', 'contrast', 'gamma', 'black point', 'white point', 'invert', 'jit.brcosa', 'correction'],
  info: {
    overview:
      'Remaps brightness: anything below In black becomes black, above In white becomes white, Gamma bends the middle, and Out black/white set the final range. Setting Out black above Out white inverts the image.',
    tips: [
      'Pull In black up and In white down to add punch to a flat webcam.',
      'Out black 1, Out white 0 is an invert; set Gamma below 1 to lift the shadows.',
    ],
    pairsWith: ['color-correction', 'image-fx-threshold', 'webcam', 'main-output'],
  },
}

const executor = makeImageFxExecutor('levels')

export default defineNode({ definition, executor })
