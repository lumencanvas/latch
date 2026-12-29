import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Instances 3D: one shape drawn hundreds of times in a single draw call (THREE.InstancedMesh).
 * Copies are placed by a layout (grid, ring, spiral, line, random) or by a Positions list, and a
 * Values list can drive each copy's height or size and colour, so a spectrum becomes a city, a
 * point stream becomes an asteroid field, a data array becomes a 3D bar chart.
 */
const SHAPES = ['box', 'sphere', 'cone', 'cylinder', 'octahedron', 'tetrahedron', 'torus'] as const

const definition: NodeDefinition = {
  id: 'instances-3d',
  name: 'Instances 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Draw one shape hundreds of times: grid, ring, spiral or your own positions, with heights and colours from data',
  icon: 'boxes',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'positions', type: 'data', label: 'Positions' },
    { id: 'values', type: 'data', label: 'Values (0–1)' },
    { id: 'material', type: 'material3d', label: 'Material' },
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'spin', type: 'number', label: 'Spin' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'count', type: 'number', label: 'Count' },
  ],
  controls: [
    { id: 'shape', type: 'select', label: 'Shape', default: 'box', props: { options: [...SHAPES] } },
    {
      id: 'layout', type: 'select', label: 'Layout', default: 'grid',
      props: { options: [
        { value: 'grid', label: 'Grid (floor)' },
        { value: 'ring', label: 'Ring' },
        { value: 'spiral', label: 'Spiral (sunflower)' },
        { value: 'line', label: 'Line' },
        { value: 'random', label: 'Random cloud' },
      ] },
      description: 'Used when Positions is not wired.',
    },
    { id: 'count', type: 'number', label: 'Count', default: 64, props: { min: 1, max: 5000, step: 1 } },
    { id: 'spacing', type: 'number', label: 'Spacing', default: 1.2, props: { min: 0.05, max: 20, step: 0.05 } },
    { id: 'size', type: 'number', label: 'Size', default: 0.8, props: { min: 0.01, max: 20, step: 0.01 } },
    {
      id: 'valueMode', type: 'select', label: 'Values Drive', default: 'height',
      props: { options: [
        { value: 'height', label: 'Height (bars stand on the floor)' },
        { value: 'scale', label: 'Size' },
        { value: 'none', label: 'Color only' },
      ] },
    },
    { id: 'valueScale', type: 'number', label: 'Value Scale', default: 4, props: { min: 0, max: 50, step: 0.1 } },
    { id: 'color', type: 'color', label: 'Color (low)', default: '#3a7bff' },
    { id: 'color2', type: 'color', label: 'Color (high)', default: '#ff3df0' },
    { id: 'emissive', type: 'slider', label: 'Glow', default: 0.25, props: { min: 0, max: 2, step: 0.05 } },
    { id: 'seed', type: 'number', label: 'Random Seed', default: 1, props: { min: 0, max: 9999, step: 1 } },
  ],
  info: {
    overview:
      'Draws one shape many times, fast (a single GPU draw call however many copies). Without inputs it lays out Count copies as a grid, ring, spiral, line or random cloud. Wire a Positions list (from Point Stream 3D, or any array of {x, y, z} / [x, y, z], optionally with s for size) to place them yourself. Wire a Values list (numbers 0–1, like Audio Analyzer’s Spectrum) to drive each copy’s height or size and blend its colour from low to high.',
    tips: [
      'Audio Analyzer → Spectrum into Values with the Grid or Ring layout makes a sound-reactive city.',
      'Point Stream 3D → Positions with the Octahedron shape makes an asteroid field.',
      'Wire it straight into Scene 3D (not through a Group: a group copies objects once and would freeze the instances).',
      'Spin rotates every copy in place (radians); wire Time into it.',
    ],
    pairsWith: ['point-stream-3d', 'audio-analyzer', 'scene-3d', 'material-3d', 'collide-3d'],
  },
  tags: ['instances', 'instancing', 'many', 'copies', 'grid', 'particles', 'city', 'bars', 'scatter', '3d'],
}

export default defineNode({ definition })
