import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('normal-map')!

const definition: NodeDefinition = {
  id: 'image-fx-normal-map',
  name: 'Normal Map FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Turns brightness into a normal map for lighting 3D materials.',
  icon: 'layers-3',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'normal map', 'normal map top', 'bump', 'height map', 'material', '3d', 'jit.normalize', 'texture'],
  info: {
    overview:
      'Treats brightness as height and outputs the surface direction at each pixel as colour (a tangent-space normal map), the purple-blue image 3D materials use to fake bumps. Strength sets how steep the bumps are.',
    tips: [
      'Feed a noise texture in and wire the output to a 3D material\'s normal map for a bumpy surface.',
      'Turn on Flip green if the bumps look inverted in an engine that uses the DirectX convention.',
    ],
    pairsWith: ['material-3d', 'shader', 'image-fx-emboss', 'render-3d'],
  },
}

const executor = makeImageFxExecutor('normal-map')

export default defineNode({ definition, executor })
