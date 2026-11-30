import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { makeImageFxExecutor } from '../shared'

const preset = getPresetById('lens')!

const definition: NodeDefinition = {
  id: 'image-fx-lens',
  name: 'Lens FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Bends the image like a lens: barrel (fisheye) or pincushion.',
  icon: 'aperture',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['fx', 'lens', 'lens distort top', 'fisheye', 'barrel', 'pincushion', 'distortion', 'jit.gl.pix', 'vj'],
  info: {
    overview:
      'Distorts the image radially. A positive Amount bulges it like a fisheye (barrel); a negative one pinches it (pincushion). Zoom crops back in to hide the edges.',
    tips: [
      'A small negative Amount undoes the barrel of a wide webcam lens.',
      'Wire an audio level into Amount for a bass-driven bulge.',
    ],
    pairsWith: ['webcam', 'image-fx-crop', 'shader', 'main-output'],
  },
}

const executor = makeImageFxExecutor('lens')

export default defineNode({ definition, executor })
