import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { GENERATOR_SIZE_CONTROLS, runImageFx } from '../shared'

export const preset = getPresetById('shape-texture')!

const definition: NodeDefinition = {
  id: 'shape-texture',
  name: 'Shape Texture',
  version: '1.0.0',
  category: 'visual',
  description: 'A circle, rectangle, polygon or ring on a background, with soft edges.',
  icon: 'shapes',
  platforms: ['web', 'electron'],
  inputs: generateModulationInputs(preset.uniforms),
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    ...generateControlsFromUniforms(preset.uniforms)
    .map((c) => (c.id === 'u_sides' ? { ...c, when: { u_shape: 'polygon' } } : c.id === 'u_thickness' ? { ...c, when: { u_shape: 'ring' } } : c)),
    ...GENERATOR_SIZE_CONTROLS,
  ],
  tags: ['shape', 'circle', 'rectangle', 'polygon', 'ring', 'mask', 'rectangle top', 'circle top', 'generator'],
  info: {
    overview:
      'Draws one shape: a circle, rectangle, regular polygon or ring, sized, rotated and placed anywhere, with a soft edge. Handy as a mask, a spotlight, or a beat-reactive graphic.',
    tips: [
      'Wire a kick envelope into Size for a shape that pulses with the beat.',
      'Use it as a mask: Blend two images in Multiply mode with the shape.',
    ],
    pairsWith: ['blend', 'envelope-visual', 'feedback', 'main-output'],
  },
}

const executor = (ctx: ExecutionContext) => runImageFx(ctx, preset)

export default defineNode({ definition, executor })
