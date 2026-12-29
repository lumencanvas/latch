import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import {
  getPresetById,
  generateControlsFromUniforms,
  generateModulationInputs,
} from '@/services/visual/ShaderPresets'

export const preset = getPresetById('feedback')!

const definition: NodeDefinition = {
  id: 'feedback',
  name: 'Feedback FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Trails and echoes: the last frame, zoomed, turned and faded, under the source.',
  icon: 'refresh-ccw-dot',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Clear the trail' },
    ...generateModulationInputs(preset.uniforms),
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: generateControlsFromUniforms(preset.uniforms),
  tags: ['feedback', 'trails', 'echo', 'video feedback', 'feedback top', 'cache', 'jit.fx', 'gemframebuffer', 'tunnel', 'vj', 'fx'],
  info: {
    overview:
      'Feeds the output back into itself: each frame, the last frame is zoomed, rotated, shifted, hue-shifted and faded by Amount, then mixed under the source. Moving sources leave trails; a little zoom makes tunnels.',
    tips: [
      'Amount near 1 gives long trails; around 0.8 they fade fast. Above 1.0 zoom pulls the trail outward, below pulls it in.',
      'Small Rotate plus Zoom makes a spiral tunnel; Hue Shift cycles the colours as the trail ages.',
      'Wire an LFO or audio level into Zoom or Rotate, and a trigger into Reset to clear it on a beat.',
    ],
    pairsWith: ['webcam', 'shader', 'blur', 'image-fx-kaleidoscope', 'main-output'],
  },
}

export default defineNode({ definition })
