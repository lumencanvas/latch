import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Text Overlay: words and numbers drawn over any texture (a score over a game, a caption over the
 * webcam, a title over a visual). {value} and {value2} in the text are replaced by the inputs.
 */
const definition: NodeDefinition = {
  id: 'text-overlay',
  name: 'Text Overlay',
  version: '1.0.0',
  category: 'visual',
  description: 'Draw text and live numbers over a texture: scores, captions, titles',
  icon: 'type',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'text', type: 'string', label: 'Text' },
    { id: 'value', type: 'any', label: 'Value' },
    { id: 'value2', type: 'any', label: 'Value 2' },
    { id: 'subtitle', type: 'string', label: 'Subtitle' },
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    { id: 'text', type: 'text', label: 'Text', default: 'SCORE {value}', props: { placeholder: 'Use {value} and {value2}' } },
    { id: 'subtitle', type: 'text', label: 'Subtitle', default: '', props: { placeholder: 'A smaller second line' } },
    {
      id: 'position', type: 'select', label: 'Position', default: 'top-left',
      props: { options: ['top-left', 'top', 'top-right', 'center', 'bottom-left', 'bottom', 'bottom-right'] },
    },
    { id: 'size', type: 'number', label: 'Size', default: 36, props: { min: 8, max: 300, step: 1 } },
    { id: 'font', type: 'select', label: 'Font', default: 'mono', props: { options: ['mono', 'sans', 'serif'] } },
    { id: 'color', type: 'color', label: 'Color', default: '#ffffff' },
    { id: 'glow', type: 'color', label: 'Glow', default: '#00e5ff' },
    { id: 'glowAmount', type: 'slider', label: 'Glow Amount', default: 0.6, props: { min: 0, max: 1, step: 0.05 } },
    { id: 'box', type: 'toggle', label: 'Backing Box', default: false },
    { id: 'decimals', type: 'number', label: 'Number Decimals', default: 0, props: { min: 0, max: 6, step: 1 } },
  ],
  info: {
    overview:
      'Draws text over the Source texture (or over black when unwired). {value} and {value2} in the text are replaced by the Value inputs, so “SCORE {value}” with a Counter wired in becomes a live score. A Subtitle input adds a smaller second line, and Text wired in replaces the Text control.',
    tips: [
      'Put it last before Main Output so the text sits on top of everything.',
      'Center position with a big size makes a title or GAME OVER screen.',
      'Numbers are rounded to Number Decimals.',
    ],
    pairsWith: ['render-3d', 'counter', 'main-output', 'webcam', 'template'],
  },
  tags: ['text', 'overlay', 'hud', 'score', 'caption', 'title', 'label', 'type'],
}

export default defineNode({ definition })
