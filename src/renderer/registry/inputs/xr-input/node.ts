import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * XR Input (5.12): the head, and one side's controller or hand, from the VR or AR session a Render
 * 3D node entered. The session's own loop reads each XR frame (xrSession.ts); this reports the
 * latest, in the scene's space, so a hand can be wired straight into a Transform 3D.
 */
const definition: NodeDefinition = {
  id: 'xr-input',
  name: 'XR Input',
  version: '1.0.0',
  category: 'inputs',
  description: 'Your head, controllers and hands in VR or AR: positions in the scene, triggers, thumbsticks and pinches',
  icon: 'glasses',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [
    { id: 'x', type: 'number', label: 'X' },
    { id: 'y', type: 'number', label: 'Y' },
    { id: 'z', type: 'number', label: 'Z' },
    { id: 'rotX', type: 'number', label: 'Rot X' },
    { id: 'rotY', type: 'number', label: 'Rot Y' },
    { id: 'rotZ', type: 'number', label: 'Rot Z' },
    { id: 'trigger', type: 'number', label: 'Trigger' },
    { id: 'select', type: 'boolean', label: 'Select' },
    { id: 'squeeze', type: 'number', label: 'Squeeze' },
    { id: 'stickX', type: 'number', label: 'Stick X' },
    { id: 'stickY', type: 'number', label: 'Stick Y' },
    { id: 'buttonA', type: 'boolean', label: 'A / X' },
    { id: 'buttonB', type: 'boolean', label: 'B / Y' },
    { id: 'landmarks', type: 'data', label: 'Hand Landmarks' },
    { id: 'tracked', type: 'boolean', label: 'Tracked' },
    { id: 'headX', type: 'number', label: 'Head X' },
    { id: 'headY', type: 'number', label: 'Head Y' },
    { id: 'headZ', type: 'number', label: 'Head Z' },
    { id: 'headRotX', type: 'number', label: 'Head Rot X' },
    { id: 'headRotY', type: 'number', label: 'Head Rot Y' },
    { id: 'headRotZ', type: 'number', label: 'Head Rot Z' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    {
      id: 'side',
      type: 'select',
      label: 'Hand',
      default: 'right',
      props: { options: [{ value: 'right', label: 'Right' }, { value: 'left', label: 'Left' }] },
    },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'select', bind: 'side', label: 'Hand' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['vr', 'ar', 'xr', 'webxr', 'headset', 'quest', 'vision pro', 'controller', 'hand tracking', 'pinch', 'thumbstick', 'head'],
  info: {
    overview:
      'Reads a VR or AR headset while a Render 3D node is in VR or AR (its Enter VR and Enter AR buttons). X, Y and Z are where the chosen hand or controller is in the scene, in metres, and Rot X/Y/Z its rotation in degrees, ready for Transform 3D. With controllers: Trigger (0–1), Select (the trigger pulled), Squeeze, the thumbstick and the A/B (X/Y on the left) buttons. With hand tracking: Trigger is how close your thumb and index finger are, Select is a pinch, and Hand Landmarks are the 21 joints in Hand Tracking’s order. Head X/Y/Z and Head Rot are where you are looking from.',
    tips: [
      'X/Y/Z and Rot X/Y/Z → Transform 3D on a Box 3D → Physics Body set to Follow its position: a paddle in your hand that knocks things over.',
      'Select → a trigger input: pinch or pull the trigger to fire it.',
      'Use two XR Input nodes, one Right and one Left, for both hands.',
      'Outside VR or AR everything reads 0 and Tracked is off.',
    ],
    pairsWith: ['render-3d', 'transform-3d', 'physics-body', 'avatar-pose'],
  },
}

export default defineNode({ definition })
