import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'

/**
 * Physics World (5.11): a Rapier world, stepped each frame before the Physics Bodies wired to it.
 * Shared code (stepping, contacts, shapes) is in ../physics.ts.
 */
const definition: NodeDefinition = {
  id: 'physics-world',
  name: 'Physics World',
  version: '1.0.0',
  category: '3d',
  description: 'Gravity, a floor and time for Physics Body nodes: things fall, bounce, stack and collide',
  icon: 'orbit',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'gravityX', type: 'number', label: 'Gravity X' },
    { id: 'gravityY', type: 'number', label: 'Gravity Y' },
    { id: 'gravityZ', type: 'number', label: 'Gravity Z' },
    { id: 'speed', type: 'number', label: 'Speed' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'world', type: 'physics', label: 'World' },
    { id: 'bodies', type: 'number', label: 'Bodies' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'gravityY', type: 'number', label: 'Gravity Y', default: -9.81, props: { min: -50, max: 50, step: 0.1 } },
    { id: 'gravityX', type: 'number', label: 'Gravity X', default: 0, props: { min: -50, max: 50, step: 0.1 } },
    { id: 'gravityZ', type: 'number', label: 'Gravity Z', default: 0, props: { min: -50, max: 50, step: 0.1 } },
    { id: 'speed', type: 'slider', label: 'Speed', default: 1, props: { min: 0, max: 4, step: 0.05 }, description: '1 is real time, 0 pauses, 0.25 is slow motion.' },
    { id: 'floor', type: 'toggle', label: 'Floor', default: true, description: 'An invisible ground at Floor Y that bodies land on. Add a Plane 3D to see it.' },
    { id: 'floorY', type: 'number', label: 'Floor Y', default: 0, props: { step: 0.1 }, when: { floor: true } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'number', bind: 'gravityY', label: 'Gravity Y' }] },
      { widgets: [{ type: 'slider', bind: 'speed', label: 'Speed' }] },
      { widgets: [{ type: 'toggle', bind: 'floor', label: 'Floor' }] },
      { widgets: [{ type: 'button', bind: 'reset', label: 'Reset' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'gravityX', label: 'Gravity X' }, { type: 'number', bind: 'gravityZ', label: 'Gravity Z' }] },
      { surfaces: ['panel'], when: { floor: true }, widgets: [{ type: 'number', bind: 'floorY', label: 'Floor Y' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['physics', 'rapier', 'gravity', 'rigid body', 'simulation', 'fall', 'bounce', 'collision', 'world', 'game', '3d'],
  info: {
    overview:
      'Makes a physics world for Physics Body nodes: wire World into each Body, and the objects wired through them fall, bounce, stack and knock each other over. Gravity pulls down at 9.81 m/s² (one unit is a metre), and an invisible Floor at Floor Y catches them. Speed slows time down (0.25 is slow motion) or pauses it (0); Reset puts every body back where it started. Runs Rapier, which loads with the first physics node.',
    tips: [
      'Wire a phone’s tilt (Device Motion) into Gravity X and Z to tip the world.',
      'Gravity Y of 0 floats everything: push bodies around in space.',
      'Turn Floor off to let things fall forever, or build your own ground from a Box 3D with a Physics Body that Stays.',
      'Wire a key or a beat into Reset to drop everything again.',
    ],
    pairsWith: ['physics-body', 'scene-3d', 'plane-3d', 'box-3d', 'sphere-3d'],
  },
}

export default defineNode({ definition, actions: { reset: (nodeId) => press(nodeId, 'reset') } })
