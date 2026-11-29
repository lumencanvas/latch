import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('painterly')!

const definition: NodeDefinition = {
  id: 'image-fx-painterly',
  name: 'Painterly FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Turns the image into flat, brush-like patches while keeping edges sharp.',
  icon: 'brush',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'painterly', 'kuwahara', 'oil paint', 'watercolor', 'cartoon', 'stylize', 'jit.fx', 'artistic'],
  info: {
    overview:
      'A Kuwahara filter: around each pixel it averages four small squares and keeps the flattest one, so smooth areas turn into flat patches while edges stay crisp, like oil paint. Brush size sets the patch size.',
    tips: [
      'Brush size 2–3 keeps faces readable; 5 is very abstract (and the slowest).',
      'Follow it with Edges FX blended on top for an inked cartoon.',
    ],
    pairsWith: ['webcam', 'image-fx-edges', 'image-fx-levels', 'main-output'],
  },
}

const executor = makeImageFxExecutor('painterly')

export default defineNode({ definition, executor })
