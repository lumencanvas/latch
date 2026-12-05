import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../../visual/shared'

const preset = getPresetById('edge-blend')!

/** Edge Blend (parity plan 8.4): soft edges for projectors that overlap. The shader is `fx/edge-blend.ts`. */
const definition: NodeDefinition = {
  id: 'edge-blend',
  name: 'Edge Blend',
  version: '1.0.0',
  category: 'projection',
  description: 'Fades the edges where two projectors overlap, so the overlap is no brighter than the rest.',
  icon: 'blend',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['edge blend', 'edge blending', 'projector', 'projection mapping', 'overlap', 'soft edge', 'multi projector', 'panorama', 'installation', 'output'],
  info: {
    overview:
      'Two projectors side by side are overlapped a little so there is no seam, but where they overlap the light adds up into a bright band. Edge Blend fades each projector\'s image across the overlap so the two add up to even brightness. Set the width of the overlap on the edges that overlap (Right on the left projector, Left on the right one), as a share of the image. Curve sets how soft the fade is, and Gamma matches the projectors.',
    tips: [
      'Send the left half of the picture (Crop FX) through an Edge Blend with Right set, the right half through one with Left set, each to its own Output Window.',
      'The overlap on both projectors must be the same width for the light to add up evenly.',
      'If the overlap still looks bright, raise Gamma a little; if it looks dark, lower it.',
      'Put Corner Pin after it to line the overlaps up on the wall.',
    ],
    pairsWith: ['output-window', 'corner-pin', 'image-fx-crop'],
  },
}

const executor = makeImageFxExecutor('edge-blend')

export default defineNode({ definition, executor })
