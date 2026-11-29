import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('crop')!

const definition: NodeDefinition = {
  id: 'image-fx-crop',
  name: 'Crop FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Keeps a rectangle of the image, cut in from each edge.',
  icon: 'crop',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'crop', 'crop top', 'cut', 'frame', 'trim', 'jit.matrix srcdim', 'video', 'vj'],
  info: {
    overview:
      'Cuts each edge in by a fraction of the frame. Fill stretches what is left to the full frame; In place keeps it where it was and clears the rest, ready to layer with Blend.',
    tips: [
      'Animate Left and Right together with an LFO for a letterbox that breathes.',
      'Use In place with Blend to cut a window in one image over another.',
    ],
    pairsWith: ['transform-2d', 'blend', 'image-fx-tile', 'main-output'],
  },
}

const executor = makeImageFxExecutor('crop')

export default defineNode({ definition, executor })
