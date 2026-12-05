import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { GENERATOR_SIZE_CONTROLS, runImageFx } from '../shared'

export const preset = getPresetById('test-pattern')!

const definition: NodeDefinition = {
  id: 'test-pattern',
  name: 'Test Pattern',
  version: '1.0.0',
  category: 'visual',
  alsoIn: ['projection'],
  description: 'A grid, colour bars or circles with a centre cross, for lining up projectors and checking a chain.',
  icon: 'grid-2x2-check',
  platforms: ['web', 'electron'],
  inputs: generateModulationInputs(preset.uniforms),
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    ...generateControlsFromUniforms(preset.uniforms),
    ...GENERATOR_SIZE_CONTROLS,
  ],
  tags: ['test pattern', 'test top', 'calibration', 'grid', 'color bars', 'alignment', 'projector', 'smpte', 'generator'],
  info: {
    overview:
      'Draws an alignment pattern: a pixel grid, colour bars or concentric circles, always with a centre cross and a border. The moving line shows the chain is updating every frame.',
    tips: [
      'Send it to an output window to line up a projector before the show.',
      'Put it through an effect to see exactly what the effect does to straight lines.',
    ],
    pairsWith: ['main-output', 'image-fx-lens', 'transform-2d', 'image-fx-crop'],
  },
}

const executor = (ctx: ExecutionContext) => runImageFx(ctx, preset)

export default defineNode({ definition, executor })
