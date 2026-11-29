import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('zoom-blur')!

const definition: NodeDefinition = {
  id: 'image-fx-zoom-blur',
  name: 'Zoom Blur FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Streaks the image outward from a point, like zooming during a long exposure.',
  icon: 'zoom-in',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'zoom blur', 'radial blur', 'blur top', 'speed', 'motion blur', 'warp', 'jit.fx', 'vj'],
  info: {
    overview:
      'Averages samples along lines from Centre outward, so the image streaks away from that point. Strength sets the streak length.',
    tips: [
      'Wire a kick envelope into Strength for a punch on every beat.',
      'Move Centre to follow a tracked point, such as a hand from MediaPipe.',
    ],
    pairsWith: ['envelope-visual', 'feedback', 'webcam', 'main-output'],
  },
}

const executor = makeImageFxExecutor('zoom-blur')

export default defineNode({ definition, executor })
