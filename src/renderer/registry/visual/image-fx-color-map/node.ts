import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { PALETTES } from '@/engine/executors/color-ramp'
import { getPresetById, generateControlsFromUniforms, generateModulationInputs } from '@/services/visual/ShaderPresets'
import { runImageFx } from '../shared'

const preset = getPresetById('color-map')!

/** Color Ramp's palettes, or Custom to edit the colours with the gradient editor. */
const PALETTE_OPTIONS = [...Object.keys(PALETTES), 'custom'].map((value) => ({
  value,
  label: value === 'custom' ? 'Custom gradient' : value[0].toUpperCase() + value.slice(1),
}))

const definition: NodeDefinition = {
  id: 'image-fx-color-map',
  name: 'Color Map FX',
  version: '1.0.0',
  category: 'visual',
  description: 'Recolours by brightness through a palette or gradient: heat maps, false colour, duotones.',
  icon: 'palette',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }, ...generateModulationInputs(preset.uniforms)],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    { id: 'palette', type: 'select', label: 'Palette', default: 'viridis', description: 'A Color Ramp palette, or Custom to edit the colours', props: { options: PALETTE_OPTIONS } },
    // The gradient editor only matters for a custom palette.
    ...generateControlsFromUniforms(preset.uniforms).map((c) => (c.id === 'u_colors' ? { ...c, when: { palette: 'custom' } } : c)),
  ],
  tags: ['fx', 'color map', 'lookup top', 'false color', 'heat map', 'gradient map', 'duotone', 'palette', 'jit.charmap', 'lut'],
  info: {
    overview:
      'Looks up each pixel\'s brightness in a list of colours: dark pixels take the first colour, bright ones the last. Pick one of Color Ramp\'s palettes or Custom to edit your own gradient. Repeat and Offset cycle through the colours for psychedelic banding.',
    tips: [
      'Fire or Heat on a webcam gives a thermal-camera look; two colours make a duotone.',
      'Animate Offset with a Time node to make the colours flow through the image.',
      'Mix below 1 tints the original instead of replacing it.',
    ],
    pairsWith: ['color-ramp', 'webcam', 'image-fx-levels', 'main-output'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const palette = ctx.str('palette', 'viridis')
  const stops = PALETTES[palette]
  if (!stops) return runImageFx(ctx, preset)
  // A named palette replaces the custom colours (the uniform takes [r, g, b] stops too).
  const controls = new Map(ctx.controls)
  controls.set('u_colors', stops)
  return runImageFx({ ...ctx, controls } as ExecutionContext, preset)
}

export default defineNode({ definition, executor })
