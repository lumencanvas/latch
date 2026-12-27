import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'analyze-image',
  name: 'Analyze Image',
  version: '1.0.0',
  category: 'visual',
  description: 'Measures an image: its average colour, brightness and brightest point.',
  icon: 'scan-search',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }],
  outputs: [
    { id: 'color', type: 'array', label: 'Average Color', description: '[r, g, b], each 0–1' },
    { id: 'brightness', type: 'number', label: 'Brightness', description: 'Average brightness, 0–1' },
    { id: 'brightestX', type: 'number', label: 'Brightest X', description: '0–1 from the left' },
    { id: 'brightestY', type: 'number', label: 'Brightest Y', description: '0–1 from the bottom, like shader positions' },
  ],
  controls: [],
  tags: ['analyze', 'average color', 'brightness', 'luminance', 'brightest point', 'analyze top', 'jit.3m', 'measure', 'tracking'],
  info: {
    overview:
      'Shrinks its source to a 64 × 64 summary on the GPU and reads it back without holding up the frame, giving the average colour, average brightness and where the brightest spot is. Values lag the image by a frame or two.',
    tips: [
      'Wire Brightness into an audio gain or a light, so the room reacts to the picture.',
      'Brightest X/Y follow a torch or phone light in a webcam: feed them to Shape Texture position.',
    ],
    pairsWith: ['webcam', 'shape-texture', 'map-range', 'smooth'],
  },
}

export default defineNode({ definition })
