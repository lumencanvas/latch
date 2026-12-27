import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import {
  getPresetById,
  generateControlsFromUniforms,
  generateModulationInputs,
} from '@/services/visual/ShaderPresets'

export const preset = getPresetById('pixel-sort')!

const definition: NodeDefinition = {
  id: 'image-fx-pixel-sort',
  name: 'Pixel Sort FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Sorts runs of pixels by brightness into glitchy streaks.',
  icon: 'arrow-down-wide-narrow',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Start sorting again from the source (Accumulate mode)' },
    ...generateModulationInputs(preset.uniforms),
    { id: 'steps', type: 'number', label: 'Steps per Frame' },
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    ...generateControlsFromUniforms(preset.uniforms),
    { id: 'steps', type: 'number', label: 'Steps per Frame', default: 24, description: 'Sort steps each frame: longer streaks cost more', props: { min: 1, max: 96, step: 1 } },
    {
      id: 'mode', type: 'select', label: 'Mode', default: 'live',
      description: 'Live sorts each new frame; Accumulate keeps sorting the last result until Reset',
      props: { options: [{ value: 'live', label: 'Live' }, { value: 'accumulate', label: 'Accumulate' }] },
    },
    {
      id: 'resolution', type: 'select', label: 'Resolution', default: 'half',
      description: 'Lower resolution sorts longer streaks for the same cost',
      props: { options: [{ value: 'full', label: 'Full' }, { value: 'half', label: 'Half' }, { value: 'quarter', label: 'Quarter' }] },
    },
  ],
  tags: ['fx', 'pixel sort', 'pixelsort', 'glitch', 'sort', 'databending', 'streaks', 'jit.fx', 'vj'],
  info: {
    overview:
      'Sorts pixels along rows (or columns) by brightness, but only those whose brightness is inside the Range, so mid-tones melt into streaks while shadows and highlights hold. Live re-sorts every frame for short streaks on video; Accumulate keeps sorting the same image, so streaks grow until you Reset.',
    tips: [
      'Narrow the Range to sort only part of the image; widen it to melt everything.',
      'Accumulate on a still image or a paused video makes the classic long pixel-sort streaks.',
      'Each step is a full pass on the GPU: raise Steps for longer streaks, or lower Resolution to keep it fast.',
    ],
    pairsWith: ['webcam', 'image-fx-glitch', 'image-fx-rgb-shift', 'main-output'],
  },
}

export default defineNode({ definition })
