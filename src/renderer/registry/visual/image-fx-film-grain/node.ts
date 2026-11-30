import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('film-grain')!

const definition: NodeDefinition = {
  id: 'image-fx-film-grain',
  name: 'Film Grain FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Adds moving film grain and a little flicker.',
  icon: 'film',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'film grain', 'noise', 'grain', 'film', 'analog', 'jit.noise', 'texture', 'retro'],
  info: {
    overview:
      'Adds fresh random grain 24 times a second, with an optional gentle brightness flicker. Grain size sets how coarse it is; Mono grain keeps it grey instead of coloured.',
    tips: [
      'A small Amount (0.05–0.1) takes the clean digital edge off generated visuals.',
      'Coarse coloured grain with flicker reads as old VHS.',
    ],
    pairsWith: ['image-fx-crt', 'image-fx-levels', 'video-player', 'main-output'],
  },
}

const executor = makeImageFxExecutor('film-grain')

export default defineNode({ definition, executor })
