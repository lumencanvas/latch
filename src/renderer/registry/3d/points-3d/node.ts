import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'points-3d',
  name: 'Points 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Many points in one draw: from GPU Particles\' Positions or a list of points',
  icon: 'circle-dot',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'positions', type: 'buffer', label: 'Positions', description: 'x, y, z, w per point (GPU Particles)' },
    { id: 'points', type: 'data', label: 'Points', description: 'Or a list: [x, y, z] items, {x, y, z}, or numbers in threes' },
    { id: 'size', type: 'number', label: 'Size' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'count', type: 'number', label: 'Count' },
  ],
  controls: [
    { id: 'size', type: 'slider', label: 'Size', default: 0.03, props: { min: 0.001, max: 0.5, step: 0.001 } },
    { id: 'color', type: 'color', label: 'Color', default: '#7dd3fc' },
    { id: 'opacity', type: 'slider', label: 'Opacity', default: 0.8, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'glow', type: 'toggle', label: 'Glow (add up)', default: true },
    { id: 'scaleWithDistance', type: 'toggle', label: 'Smaller Far Away', default: true },
  ],
  tags: ['points', 'point cloud', 'particles', 'gpu', 'buffer', 'stars', 'dots', '3d'],
  info: {
    overview:
      "Draws many points at once (one draw call): wire GPU Particles' Positions in for a GPU-moved swarm of up to a million, or a list of points (from Point Stream 3D, a data array) for a smaller cloud. Out comes an object for Scene 3D, so it's lit, moved and filmed like any other. Glow adds overlapping points together, bright where they bunch up.",
    tips: [
      'Keep Size small (0.01–0.05) for big counts; turn Glow off for solid dots.',
      'Put a Transform 3D after it to spin the whole cloud.',
    ],
    pairsWith: ['gpu-particles', 'scene-3d', 'transform-3d', 'point-stream-3d'],
  },
}

export default defineNode({ definition })
