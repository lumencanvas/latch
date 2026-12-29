import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Key Input: the computer keyboard as game controls. Arrow keys and WASD become X / Y axes, plus
 * Space, Shift and any one key you name. One window listener is shared by every Key Input node and
 * removed when the last one goes; everything releases when the window loses focus (so a key held
 * while switching apps never sticks).
 */
const definition: NodeDefinition = {
  id: 'key-input',
  name: 'Key Input',
  version: '1.0.0',
  category: 'inputs',
  description: 'Arrow keys / WASD as X and Y axes, plus Space, Shift and a custom key: game controls from the keyboard',
  icon: 'keyboard',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [
    { id: 'x', type: 'number', label: 'X (← −1 … +1 →)' },
    { id: 'y', type: 'number', label: 'Y (↓ −1 … +1 ↑)' },
    { id: 'space', type: 'boolean', label: 'Space' },
    { id: 'spacePressed', type: 'trigger', label: 'Space Pressed' },
    { id: 'shift', type: 'boolean', label: 'Shift' },
    { id: 'custom', type: 'boolean', label: 'Custom Key' },
    { id: 'customPressed', type: 'trigger', label: 'Custom Key Pressed' },
    { id: 'lastKey', type: 'string', label: 'Last Key' },
    { id: 'anyPressed', type: 'trigger', label: 'Any Key Pressed' },
    { id: 'number', type: 'number', label: 'Number Key', description: 'The digit (0–9) on the frame its key goes down, and nothing in between: into Counter’s Set Value, it jumps with the number keys' },
  ],
  controls: [
    {
      id: 'keys', type: 'select', label: 'Axis Keys', default: 'both',
      props: { options: [
        { value: 'both', label: 'Arrows and WASD' },
        { value: 'arrows', label: 'Arrows only' },
        { value: 'wasd', label: 'WASD only' },
      ] },
    },
    { id: 'customKey', type: 'text', label: 'Custom Key', default: 'e', props: { placeholder: 'e, Enter, 1…' } },
    { id: 'smoothing', type: 'slider', label: 'Axis Smoothing', default: 0, props: { min: 0, max: 0.95, step: 0.05 }, description: '0 = instant; higher eases the axes in and out like an analog stick.' },
  ],
  info: {
    overview:
      'Use the keyboard as a game controller. X is −1 with ← (or A) and +1 with → (or D); Y is +1 with ↑ (or W) and −1 with ↓ (or S). Space, Shift and one Custom Key come out as held booleans and press triggers, and Last Key names the most recent key. Number Key gives the digit of a number key on the frame it goes down. Keys typed into a text field are ignored, and everything releases when the window loses focus.',
    tips: [
      'Feed X through a Spring or Slew Limiter, then into a Transform 3D position, to steer an object.',
      'Space Pressed makes a good jump / fire / restart trigger.',
      'Raise Axis Smoothing for a softer, analog feel without extra nodes.',
      'Number Key into a Counter’s Set Value picks a scene with 1, 2, 3…; Space Pressed into its Increment steps through them.',
    ],
    pairsWith: ['transform-3d', 'spring', 'slew-limiter', 'counter', 'collide-3d'],
  },
  tags: ['keyboard', 'keys', 'arrows', 'wasd', 'game', 'controls', 'input', 'space', 'number keys', 'scenes'],
}

export default defineNode({ definition })
