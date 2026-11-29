import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('edge-detect')!

const definition: NodeDefinition = {
  id: 'image-fx-edges',
  name: 'Edges FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Finds edges and draws them white on black (GPU Sobel).',
  icon: 'scan-line',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'edges', 'edge top', 'sobel', 'outline', 'line art', 'contour', 'jit.sobel', 'canny'],
  info: {
    overview:
      'Detects edges with a Sobel filter on the GPU and shows them as white lines on black. Threshold sets how strong an edge must be to show. It is the Edge Detection shader preset as a node; CV Canny gives thinner, cleaner lines through OpenCV.',
    tips: [
      'Blend the edges over the original in Screen mode for a comic look.',
      'Lower Threshold for more detail, raise it to keep only bold outlines.',
    ],
    pairsWith: ['webcam', 'blend', 'cv-canny', 'main-output'],
  },
}

const executor = makeImageFxExecutor('edge-detect')

export default defineNode({ definition, executor })
