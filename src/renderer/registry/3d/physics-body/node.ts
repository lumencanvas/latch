import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'

/**
 * Physics Body (5.11): one 3D object's body in a Physics World. A falling body moves its object;
 * one that stays or follows goes where its object is put. Shared code is in ../physics.ts.
 */
export const MOVES = [
  { value: 'dynamic', label: 'Falls (gravity, pushes)' },
  { value: 'fixed', label: 'Stays (walls, ramps)' },
  { value: 'kinematic', label: 'Follows its position' },
]
export const SHAPES = [
  { value: 'box', label: 'Box (fits its bounds)' },
  { value: 'ball', label: 'Ball (fits its bounds)' },
  { value: 'hull', label: 'Hull (its outline, convex)' },
  { value: 'mesh', label: 'Mesh (its exact triangles)' },
]

const definition: NodeDefinition = {
  id: 'physics-body',
  name: 'Physics Body',
  version: '1.0.0',
  category: '3d',
  description: 'Gives a 3D object a body in a Physics World: it falls, bounces and collides, or stays put as a wall',
  icon: 'box',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'world', type: 'physics', label: 'World', required: true },
    { id: 'object', type: 'object3d', label: 'Object', required: true },
    { id: 'push', type: 'trigger', label: 'Push' },
    { id: 'pushX', type: 'number', label: 'Push X' },
    { id: 'pushY', type: 'number', label: 'Push Y' },
    { id: 'pushZ', type: 'number', label: 'Push Z' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'x', type: 'number', label: 'X' },
    { id: 'y', type: 'number', label: 'Y' },
    { id: 'z', type: 'number', label: 'Z' },
    { id: 'speed', type: 'number', label: 'Speed (m/s)' },
    { id: 'hit', type: 'trigger', label: 'Hit' },
    { id: 'touching', type: 'boolean', label: 'Touching' },
    { id: 'force', type: 'number', label: 'Force' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'moves', type: 'select', label: 'Moves', default: 'dynamic', props: { options: MOVES } },
    { id: 'shape', type: 'select', label: 'Shape', default: 'box', props: { options: SHAPES }, description: 'Fitted to the object, scale included. Mesh is for bodies that stay or follow: a falling body that is a Mesh uses its Hull.' },
    { id: 'mass', type: 'number', label: 'Mass (kg)', default: 1, props: { min: 0.001, max: 10000, step: 0.1 }, when: { moves: 'dynamic' } },
    { id: 'bounce', type: 'slider', label: 'Bounce', default: 0.3, props: { min: 0, max: 1, step: 0.01 }, description: '0 lands dead, 1 bounces back as high. Two bodies bounce as the bouncier one.' },
    { id: 'friction', type: 'slider', label: 'Friction', default: 0.5, props: { min: 0, max: 2, step: 0.01 }, description: '0 slides like ice. Two bodies grip as the slipperier one.' },
    { id: 'drag', type: 'slider', label: 'Drag', default: 0, props: { min: 0, max: 5, step: 0.01 }, when: { moves: 'dynamic' }, description: 'Air resistance: slows it down, falling included (1 is floaty).' },
    { id: 'spinDrag', type: 'slider', label: 'Spin Drag', default: 0.05, props: { min: 0, max: 10, step: 0.01 }, when: { moves: 'dynamic' }, description: 'Slows its spinning, so a rolling ball comes to rest (3 stops one in a few metres; 0 rolls on for ever).' },
    { id: 'upright', type: 'toggle', label: 'Upright', default: false, when: { moves: 'dynamic' }, description: 'Never tips or spins: for a player or a character.' },
    { id: 'fast', type: 'toggle', label: 'Fast', default: false, when: { moves: 'dynamic' }, description: 'For something quick and small (a bullet, a ball shot hard): checks between steps so it can’t pass through a thin body that moves (walls that stay stop it anyway).' },
    { id: 'pushX', type: 'number', label: 'Push X', default: 0, props: { step: 0.1 } },
    { id: 'pushY', type: 'number', label: 'Push Y', default: 5, props: { step: 0.1 } },
    { id: 'pushZ', type: 'number', label: 'Push Z', default: 0, props: { step: 0.1 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'select', bind: 'moves', label: 'Moves' }] },
      { widgets: [{ type: 'select', bind: 'shape', label: 'Shape' }] },
      { widgets: [{ type: 'slider', bind: 'bounce', label: 'Bounce' }] },
      { widgets: [{ type: 'button', bind: 'push', label: 'Push' }, { type: 'button', bind: 'reset', label: 'Reset' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'number', bind: 'mass', label: 'Mass (kg)' }] },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'friction', label: 'Friction' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'slider', bind: 'drag', label: 'Drag' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'slider', bind: 'spinDrag', label: 'Spin Drag' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'toggle', bind: 'upright', label: 'Upright' }] },
      { surfaces: ['panel'], when: { moves: 'dynamic' }, widgets: [{ type: 'toggle', bind: 'fast', label: 'Fast' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'pushX', label: 'Push X' }, { type: 'number', bind: 'pushY', label: 'Push Y' }, { type: 'number', bind: 'pushZ', label: 'Push Z' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['physics', 'rapier', 'rigid body', 'collider', 'gravity', 'fall', 'bounce', 'collision', 'push', 'impulse', 'game', '3d'],
  info: {
    overview:
      'Puts a 3D object in a Physics World: wire World from a Physics World node and Object from a Box 3D, a model or any 3D node, then Object on into Scene 3D. A body that Falls drops, bounces, tumbles and knocks others over; one that Stays is a wall, ramp or table; one that Follows its position goes wherever you put the object (a hand-tracked paddle) and shoves what falls. Its shape is fitted to the object. Push gives it a shove of Push X/Y/Z metres per second, whatever its mass. Hit fires when it lands on or runs into something, and Force says how hard (louder sounds for harder hits).',
    tips: [
      'A falling body starts where its object is: set that with Transform 3D (or the Box’s Pos inputs). Move it later and Reset to start from there.',
      'Hit → an envelope or a drum, Force → Remap → its volume: every landing makes a sound as hard as it hit.',
      'For a paddle, wire hand or mouse X/Y into the Transform 3D before a body that Follows its position.',
      'Wire the object straight into Scene 3D (or a Group 3D you don’t move): the body’s position is its place in the scene.',
      'A Mesh shape matches a model exactly, for a floor, a bowl or a track that Stays; falling things are Box, Ball or Hull.',
      'A ball rolls on and on across a flat floor: Spin Drag of 2–4 brings it to rest.',
    ],
    pairsWith: ['physics-world', 'transform-3d', 'box-3d', 'sphere-3d', 'scene-3d', 'gltf-loader'],
  },
}

export default defineNode({ definition, actions: { push: (nodeId) => press(nodeId, 'push'), reset: (nodeId) => press(nodeId, 'reset') } })
