import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'pixel-at',
  name: 'Pixel At',
  version: '1.0.0',
  category: 'visual',
  description: 'Reads the colour of one point of an image.',
  icon: 'pipette',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'x', type: 'number', label: 'X' },
    { id: 'y', type: 'number', label: 'Y' },
  ],
  outputs: [
    { id: 'color', type: 'array', label: 'Color', description: '[r, g, b, a], each 0–1' },
    { id: 'r', type: 'number', label: 'Red' },
    { id: 'g', type: 'number', label: 'Green' },
    { id: 'b', type: 'number', label: 'Blue' },
    { id: 'brightness', type: 'number', label: 'Brightness' },
  ],
  controls: [
    { id: 'x', type: 'slider', label: 'X', default: 0.5, description: '0–1 from the left', props: { min: 0, max: 1, step: 0.001 } },
    { id: 'y', type: 'slider', label: 'Y', default: 0.5, description: '0–1 from the bottom, like shader positions', props: { min: 0, max: 1, step: 0.001 } },
  ],
  tags: ['pixel', 'color picker', 'eyedropper', 'sample', 'pick', 'pixel at', 'jit.spill', 'probe', 'read'],
  info: {
    overview:
      'Samples one point of its source and outputs its colour and brightness, read back from the GPU without holding up the frame (a frame or two late). Move the point with the X and Y sliders or wire them.',
    tips: [
      'Point it at a spot in a webcam image and wire Brightness to trigger something when a light turns on.',
      'Wire Pointer X/Y in to read whatever is under the mouse on the output.',
    ],
    pairsWith: ['webcam', 'analyze-image', 'compare', 'color-ramp'],
  },
}

export default defineNode({ definition })
