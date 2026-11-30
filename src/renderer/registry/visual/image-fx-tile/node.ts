import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('tile')!

const definition: NodeDefinition = {
  id: 'image-fx-tile',
  name: 'Tile FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Repeats the image in a grid, optionally mirroring every other tile.',
  icon: 'grid-3x3',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'tile', 'tile top', 'repeat', 'grid', 'wallpaper', 'jit.repos', 'pattern', 'vj'],
  info: {
    overview:
      'Repeats the source Across × Down times. Mirror tiles flips every other one so the edges meet seamlessly, like a kaleidoscope on a grid.',
    tips: [
      'Mirror tiles with a moving source makes a seamless wallpaper.',
      'Wire a counter into Across for a grid that grows on each beat.',
    ],
    pairsWith: ['image-fx-kaleidoscope', 'image-fx-mirror', 'shader', 'main-output'],
  },
}

const executor = makeImageFxExecutor('tile')

export default defineNode({ definition, executor })
