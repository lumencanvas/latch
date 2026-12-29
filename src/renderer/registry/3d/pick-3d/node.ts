import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'pick-3d',
  name: 'Pick 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Finds the 3D object under a point of the camera\'s view: hover and click on 3D scenes.',
  icon: 'mouse-pointer-click',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'scene', type: 'scene3d', label: 'Scene', required: true },
    { id: 'camera', type: 'camera3d', label: 'Camera', required: true },
    { id: 'x', type: 'number', label: 'X', description: '0–1 from the left (Pointer X)' },
    { id: 'y', type: 'number', label: 'Y', description: '0–1 from the bottom (Pointer Y)' },
  ],
  outputs: [
    { id: 'hit', type: 'boolean', label: 'Hit', description: 'Something is under the point' },
    { id: 'object', type: 'object3d', label: 'Object', description: 'The nearest object under the point' },
    { id: 'name', type: 'string', label: 'Name', description: 'Its name (a glTF part\'s name), or its type' },
    { id: 'point', type: 'array', label: 'Point', description: 'Where the ray meets it, [x, y, z]' },
    { id: 'normal', type: 'array', label: 'Normal', description: 'Which way the surface faces there, [x, y, z]' },
    { id: 'distance', type: 'number', label: 'Distance', description: 'From the camera' },
    { id: 'changed', type: 'trigger', label: 'Changed', description: 'Fires when the object under the point changes (onto, off or across)' },
  ],
  controls: [
    { id: 'x', type: 'number', label: 'X', default: 0.5, description: 'Used when X is not wired', props: { min: 0, max: 1, step: 0.01 } },
    { id: 'y', type: 'number', label: 'Y', default: 0.5, description: 'Used when Y is not wired', props: { min: 0, max: 1, step: 0.01 } },
  ],
  tags: ['pick', 'raycast', 'ray', 'hover', 'click', 'select', 'mouse', 'pointer', 'hit test', 'intersect', '3d', 'interaction'],
  info: {
    overview: 'Answers "what is under this point?" for a 3D scene. Wire the same Scene and Camera that go into Render 3D, and a Pointer\'s X and Y: Hit says whether the pointer is over something, Object and Name say what, Point and Normal say exactly where on its surface, and Changed fires as the pointer moves from one object to another. With X and Y at 0.5 it is what the camera looks straight at.',
    tips: [
      'Pointer Down + Hit makes a click on a 3D object; Changed is a hover in or out.',
      'Point into a Transform 3D moves a marker to where you point, on any surface.',
      'Name tells parts of a glTF model apart (the names come from the model file).',
      'Only visible objects are picked: hide one to make it click-through.',
    ],
    pairsWith: ['pointer', 'render-3d', 'scene-3d', 'camera-3d', 'transform-3d'],
  },
}

export default defineNode({ definition })
