import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('glow')!

const definition: NodeDefinition = {
  id: 'image-fx-glow',
  name: 'Glow FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Makes bright areas bloom with a soft halo.',
  icon: 'sun',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'glow', 'bloom', 'bloom top', 'halo', 'light', 'jit.gl.slab', 'dreamy', 'vj'],
  info: {
    overview:
      'Takes the parts brighter than Threshold, blurs them at half resolution, and adds them back on top, so highlights bloom. Radius sets the halo size and Intensity how strong it is.',
    tips: [
      'Lower Threshold until only the lights you want are glowing, then raise Intensity.',
      'Wire an audio level into Intensity for a glow that pumps with the music.',
    ],
    pairsWith: ['shader', 'feedback', 'image-fx-crt', 'main-output'],
  },
}

const executor = makeImageFxExecutor('glow')

export default defineNode({ definition, executor })
