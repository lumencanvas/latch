import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'pointer',
  name: 'Mouse & Touch',
  version: '1.0.0',
  category: 'inputs',
  description: 'The mouse, pen or fingers over the output (or the whole window): position, buttons, pressure, wheel and touches.',
  icon: 'mouse-pointer-2',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [
    { id: 'x', type: 'number', label: 'X', description: '0–1 from the left' },
    { id: 'y', type: 'number', label: 'Y', description: '0–1 from the bottom, like shader positions' },
    { id: 'down', type: 'boolean', label: 'Down', description: 'A button, pen or finger is pressed' },
    { id: 'buttons', type: 'number', label: 'Buttons', description: 'Pressed buttons: 1 left, 2 right, 4 middle, added together' },
    { id: 'wheel', type: 'number', label: 'Wheel', description: 'Scrolled so far, in notches (down positive)' },
    { id: 'pressure', type: 'number', label: 'Pressure', description: 'Pen or touch pressure, 0–1 (a mouse reports 0.5 while pressed)' },
    { id: 'tiltX', type: 'number', label: 'Tilt X', description: 'Pen tilt left/right, degrees' },
    { id: 'tiltY', type: 'number', label: 'Tilt Y', description: 'Pen tilt toward/away, degrees' },
    { id: 'pointerType', type: 'string', label: 'Type', description: 'mouse, pen or touch' },
    { id: 'touches', type: 'array', label: 'Touches', description: 'Every finger or pointer down, as [x, y] pairs' },
    { id: 'count', type: 'number', label: 'Count', description: 'How many are down' },
    { id: 'click', type: 'trigger', label: 'Click', description: 'Fires on each press' },
  ],
  controls: [
    {
      id: 'area', type: 'select', label: 'Area', default: 'output',
      description: 'Where to read the pointer: over the output (Main Output, Control Panel, output windows) or anywhere in the window',
      props: { options: [{ value: 'output', label: 'Output' }, { value: 'page', label: 'Whole window' }] },
    },
  ],
  tags: ['mouse', 'touch', 'pointer', 'pen', 'stylus', 'multitouch', 'mouse in', 'panel chop', 'mousestate', 'hi', 'cursor'],
  info: {
    overview:
      'Follows the mouse, a pen or your fingers. By default it reads the pointer over the output (Main Output\'s preview, the Control Panel tile, output windows), in 0–1 with the origin at the bottom left like shader positions; Whole window reads it anywhere. A pen also gives pressure and tilt, and every finger on a touch screen shows up in Touches.',
    tips: [
      'X and Y into Shape Texture\'s position makes a shape follow your finger on the output.',
      'Pressure into a brush size or an audio volume makes a pen expressive.',
      'Click into a Counter or an Envelope for a tap-to-trigger control.',
    ],
    pairsWith: ['shape-texture', 'pixel-at', 'envelope-visual', 'map-range'],
  },
}

export default defineNode({ definition })
