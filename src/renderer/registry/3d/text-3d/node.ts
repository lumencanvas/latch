import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'text-3d',
  name: 'Text 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Words as solid 3D letters, in the built-in font or any TTF, OTF or WOFF.',
  icon: 'type',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'Text', description: 'Overrides the Text control' },
    { id: 'material', type: 'material3d', label: 'Material' },
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
  ],
  controls: [
    { id: 'text', type: 'text', label: 'Text', default: 'LATCH', description: 'The words; a new line starts another row', props: { multiline: true, rows: 2 } },
    { id: 'size', type: 'number', label: 'Size', default: 0.5, props: { min: 0.01, max: 100, step: 0.01 } },
    { id: 'depth', type: 'number', label: 'Depth', default: 0.12, description: 'How thick the letters are', props: { min: 0, max: 100, step: 0.01 } },
    {
      id: 'align', type: 'select', label: 'Align', default: 'center',
      props: { options: [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }] },
    },
    { id: 'bevel', type: 'toggle', label: 'Bevel', default: false, description: 'Round the edges of the letters' },
    { id: 'curveSegments', type: 'number', label: 'Smoothness', default: 6, description: 'Steps along each curve: more is rounder and heavier', props: { min: 1, max: 32, step: 1 } },
    { id: 'font', type: 'text', label: 'Font URL', default: '', description: 'A TTF, OTF or WOFF file to use instead of the built-in JetBrains Mono' },
    { id: 'color', type: 'color', label: 'Color', default: '#e8e8e8' },
  ],
  tags: ['text', 'type', 'letters', 'words', 'title', 'logo', 'font', 'typography', 'extrude', '3d', 'geometry', 'mesh'],
  info: {
    overview:
      'Turns words into solid 3D letters you can light, spin and fly through: titles, logos, lyrics, numbers that change. Size is the height of the letters, Depth how thick they are, and Bevel rounds their edges. The built-in font is JetBrains Mono; put the URL of any TTF, OTF or WOFF file in Font URL to use another. Wire a String into Text to change the words live.',
    tips: [
      'Wire a counter or a clock through a Format node into Text for a 3D scoreboard or countdown.',
      'A new line in the text starts another row; Align lines them up left, centre or right.',
      'Changing the words rebuilds the letters: fine a few times a second, heavy every frame for long text.',
      'Free fonts to try: Google Fonts lets you download TTF files (check each font\'s licence).',
    ],
    pairsWith: ['material-3d', 'transform-3d', 'scene-3d', 'string-format'],
  },
}

export default defineNode({ definition })
