import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Line 3D (parity plan 5.6): a path through points. Thickness 0 draws a thin line (WebGL lines
 * are always one pixel wide); above 0 it becomes a tube mesh that takes a material and shadows.
 * Smooth runs a curve through the points instead of straight segments.
 */
export const DEFAULT_POINTS = '-1, 0, 0; -0.5, 0.6, 0; 0, 0, 0; 0.5, 0.6, 0; 1, 0, 0'

const definition: NodeDefinition = {
  id: 'line-3d',
  name: 'Line 3D',
  version: '1.0.0',
  category: '3d',
  description: 'A line through points in 3D: thin, or a tube with a thickness; straight or smooth, open or closed.',
  icon: 'spline',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'points', type: 'array', label: 'Points', description: 'x, y, z triples: [x, y, z, x, y, z…], [[x, y, z], …] or {x, y, z} items; overrides the Points control' },
    { id: 'thickness', type: 'number', label: 'Thickness', description: 'Overrides the Thickness control' },
    { id: 'material', type: 'material3d', label: 'Material', description: 'For a tube (Thickness above 0)' },
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
  ],
  controls: [
    { id: 'points', type: 'text', label: 'Points', default: DEFAULT_POINTS, description: 'x, y, z for each point, separated by ;' },
    { id: 'thickness', type: 'number', label: 'Thickness', default: 0, description: '0 = a thin line; more = a tube this wide', props: { min: 0, max: 10, step: 0.005 } },
    { id: 'smooth', type: 'toggle', label: 'Smooth', default: false, description: 'A curve through the points instead of straight segments' },
    { id: 'closed', type: 'toggle', label: 'Closed', default: false, description: 'Join the last point back to the first' },
    { id: 'color', type: 'color', label: 'Color', default: '#e0e0e0' },
  ],
  tags: ['line', 'path', 'polyline', 'spline', 'curve', 'tube', 'wire', 'trail', 'draw', '3d', 'geometry', 'catmull-rom'],
  info: {
    overview: 'Draws a path through a list of points in 3D. With Thickness 0 it is a thin line, cheap enough for thousands of points; give it a thickness and it becomes a tube you can light, colour with a material and cast shadows with. Smooth bends a curve through the points, and Closed joins the end back to the start for loops and rings.',
    tips: [
      'Wire a list of numbers that changes every frame (from a Code node or a sensor) to draw a live trace or a plot in 3D.',
      'Smooth with a few points makes graceful arcs; Closed + Smooth gives an organic loop.',
      'For a glowing neon line, give it a thickness and a Material 3D with emissive colour.',
    ],
    pairsWith: ['material-3d', 'scene-3d', 'transform-3d', 'point-stream-3d'],
  },
}

export default defineNode({ definition })
