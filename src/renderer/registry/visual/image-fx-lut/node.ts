import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import {
  getPresetById,
  generateControlsFromUniforms,
  generateModulationInputs,
} from '@/services/visual/ShaderPresets'
import { LOOKS } from '@/services/visual/lut'

export const preset = getPresetById('lut')!

const LOOK_OPTIONS = [
  ...Object.entries(LOOKS).map(([value, l]) => ({ value, label: l.label })),
  { value: 'file', label: 'A .cube file…' },
]

const definition: NodeDefinition = {
  id: 'image-fx-lut',
  name: 'LUT FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Colour grades through a 3D LUT: a .cube file from a colourist or camera maker, or a built-in look.',
  icon: 'swatch-book',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    ...generateModulationInputs(preset.uniforms.filter((u) => u.name === 'u_mix')),
    { id: 'url', type: 'string', label: 'URL', description: 'A .cube file on the web; overrides the file' },
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    { id: 'look', type: 'select', label: 'Look', default: 'teal-orange', props: { options: LOOK_OPTIONS } },
    { id: 'file', type: 'asset-picker', label: '.cube file', default: null, when: { look: 'file' }, props: { assetType: 'all' } },
    { id: 'url', type: 'text', label: 'or URL', default: '', when: { look: 'file' }, props: { placeholder: 'https://…/grade.cube' } },
    ...generateControlsFromUniforms(preset.uniforms.filter((u) => u.name === 'u_mix')),
  ],
  tags: ['fx', 'lut', '3d lut', 'cube', '.cube', 'color grade', 'colour grading', 'look', 'film look', 'lookup top', 'jit.charmap', 'teal and orange', 'sepia'],
  info: {
    overview:
      'Colour grades an image or video through a 3D lookup table, the format colourists, editors and camera makers share as .cube files. Pick a built-in look (teal and orange, warm, cool, film, black and white, sepia) or a .cube file from your library or the web. Mix blends between the original and the graded picture.',
    tips: [
      'Camera makers publish LUTs that turn their log footage into normal colour: load one for a webcam or a log recording.',
      'Mix below 1 gives a subtler grade; animate it for a look that fades in.',
      'Chain it after Color Correction: fix exposure first, then grade.',
    ],
    pairsWith: ['color-correction', 'video-player', 'webcam', 'main-output'],
  },
}

export default defineNode({ definition })
