import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('crt')!

const definition: NodeDefinition = {
  id: 'image-fx-crt',
  name: 'CRT FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Makes the image look like an old tube TV: curved glass, scanlines, an RGB mask.',
  icon: 'tv',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'crt', 'retro', 'tv', 'scanlines', 'vhs', 'arcade', 'jit.fx', 'vj'],
  info: {
    overview:
      'Bends the image as if on curved glass, darkens alternate lines, adds the red-green-blue stripes of a tube\'s aperture mask and darkens the corners. Each part has its own amount.',
    tips: [
      'Pair with Glow FX for the bloom of a real tube.',
      'For scanlines alone, Scanlines FX is lighter.',
    ],
    pairsWith: ['image-fx-glow', 'image-fx-scanlines', 'image-fx-film-grain', 'main-output'],
  },
}

const executor = makeImageFxExecutor('crt')

export default defineNode({ definition, executor })
