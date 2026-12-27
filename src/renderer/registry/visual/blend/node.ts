import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'blend',
  name: 'Blend',
  version: '1.0.0',
  category: 'visual',
  description: 'Blend two textures together',
  icon: 'layers',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'a', type: 'texture', label: 'A' },
    { id: 'b', type: 'texture', label: 'B' },
    { id: 'mix', type: 'number', label: 'Mix' },
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    { id: 'mix', type: 'slider', label: 'Mix', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    {
      id: 'mode', type: 'select', label: 'Mode', default: 'normal',
      props: { options: ['normal', 'add', 'multiply', 'screen', 'overlay', 'difference', 'subtract', 'lighten', 'darken', 'soft-light', 'hard-light', 'color-dodge', 'color-burn', 'over'] },
    },
  ],
  tags: ['blend', 'mix', 'composite', 'layer', 'crossfade', 'merge', 'add', 'multiply', 'screen', 'overlay', 'difference', 'subtract', 'lighten', 'darken', 'soft light', 'hard light', 'dodge', 'burn', 'over', 'alpha', 'transparent', 'composite top', 'jit.op'],
  info: {
    overview: 'Combines two texture inputs into a single output using a selectable blend mode and a mix slider: normal (a crossfade), add, multiply, screen, overlay, difference, subtract, lighten, darken, soft and hard light, colour dodge and burn, and over, which lays B on top of A wherever B is opaque (a Live2D character, a cut-out or a 3D render with a transparent background over a backdrop). This is the standard way to layer visuals together; to switch between sources instead, use Select.',
    tips: [
      'Animate the mix value with an LFO to crossfade between two sources rhythmically.',
      'Add mode is useful for combining bright elements on dark backgrounds without washing out the image.',
      'Difference of a live feed and a Frame Delay of it lights up only what moved.',
    ],
    pairsWith: ['shader', 'webcam', 'color-correction', 'lfo', 'image-loader'],
  },
}

export default defineNode({ definition })
