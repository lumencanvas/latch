import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('emboss')!

const definition: NodeDefinition = {
  id: 'image-fx-emboss',
  name: 'Emboss FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Turns the image into a raised relief lit from one side.',
  icon: 'mountain',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'emboss', 'emboss top', 'relief', 'bevel', 'stamp', '3d look', 'jit.fx', 'texture'],
  info: {
    overview:
      'Shades the image as if its brightness were height, lit from Light angle: edges facing the light brighten, those facing away darken, and flat areas turn mid grey. Colour blends the source colour back in.',
    tips: [
      'Rotate the light with an LFO for a slowly turning relief.',
      'Raise Size for broad, soft relief; keep it at 1 for crisp engraved lines.',
    ],
    pairsWith: ['image-fx-edges', 'image-fx-normal-map', 'webcam', 'main-output'],
  },
}

const executor = makeImageFxExecutor('emboss')

export default defineNode({ definition, executor })
