import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'color-correction',
  name: 'Color Correction',
  version: '1.0.0',
  category: 'visual',
  description: 'Adjust brightness, contrast, saturation, hue, and gamma',
  icon: 'palette',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'texture', type: 'texture', label: 'Texture' },
    { id: 'brightness', type: 'number', label: 'Brightness' },
    { id: 'contrast', type: 'number', label: 'Contrast' },
    { id: 'saturation', type: 'number', label: 'Saturation' },
    { id: 'hue', type: 'number', label: 'Hue (turns)' },
    { id: 'gamma', type: 'number', label: 'Gamma' },
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    { id: 'brightness', type: 'slider', label: 'Brightness', default: 0, props: { min: -1, max: 1, step: 0.01 } },
    { id: 'contrast', type: 'slider', label: 'Contrast', default: 1, props: { min: 0, max: 3, step: 0.01 } },
    { id: 'saturation', type: 'slider', label: 'Saturation', default: 1, props: { min: 0, max: 3, step: 0.01 } },
    { id: 'hue', type: 'slider', label: 'Hue (°)', default: 0, props: { min: -180, max: 180, step: 1 } },
    { id: 'gamma', type: 'slider', label: 'Gamma', default: 1, props: { min: 0.1, max: 3, step: 0.01 } },
  ],
  tags: ['color correction', 'grade', 'grading', 'levels', 'lut', 'brightness', 'contrast', 'saturation', 'hue', 'gamma', 'adjust'],
  info: {
    overview: 'Adjusts brightness, contrast, saturation, hue, and gamma of an input texture. All parameters can be driven by external inputs, making it easy to animate color grading in real time.',
    tips: [
      'Drive the hue input with an LFO for a continuously shifting palette. The wired input is in turns (1 = a full trip around the color wheel), so an LFO swinging ±1 sweeps every hue; the slider is in degrees.',
      'Set saturation to 0 to convert any texture to grayscale before further processing.',
      'Small gamma adjustments (0.8 to 1.2) can significantly improve perceived contrast without clipping highlights.',
    ],
    pairsWith: ['webcam', 'blend', 'shader', 'lfo', 'image-loader'],
  },
}

export default defineNode({ definition })
