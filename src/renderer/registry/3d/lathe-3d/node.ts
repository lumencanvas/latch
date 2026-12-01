import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { updatePrimitiveMesh } from '../shared'
import { parsePoints } from '../points'

/**
 * Lathe 3D (parity plan 5.6): a profile of (radius, height) points spun around the Y axis, like
 * a pot on a wheel: vases, bottles, bowls, chess pieces, columns.
 */
const DEFAULT_PROFILE = '0, 0; 0.4, 0; 0.5, 0.3; 0.3, 0.7; 0.25, 1; 0.35, 1.2'

const definition: NodeDefinition = {
  id: 'lathe-3d',
  name: 'Lathe 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Spins a profile of points around an axis into a solid: vases, bottles, bowls, columns.',
  icon: 'rotate-3d',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'profile', type: 'array', label: 'Profile', description: 'Points as radius, height pairs: [r, h, r, h…] or [[r, h], …]; overrides the Profile control' },
    { id: 'material', type: 'material3d', label: 'Material' },
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
  ],
  controls: [
    { id: 'profile', type: 'text', label: 'Profile', default: DEFAULT_PROFILE, description: 'Radius, height pairs from bottom to top, separated by ;' },
    { id: 'segments', type: 'number', label: 'Segments', default: 32, description: 'Steps around the axis (3 makes a prism)', props: { min: 3, max: 128, step: 1 } },
    { id: 'angle', type: 'number', label: 'Angle (°)', default: 360, description: 'How far round to spin (less than 360 cuts it open)', props: { min: 1, max: 360, step: 1 } },
    { id: 'color', type: 'color', label: 'Color', default: '#808080' },
  ],
  tags: ['lathe', 'revolve', 'spin', 'vase', 'bottle', 'bowl', 'column', 'pottery', 'surface of revolution', '3d', 'geometry', 'mesh', 'profile'],
  info: {
    overview: 'Builds a solid by spinning a profile around the vertical axis, the way a potter shapes clay on a wheel. The profile is a list of points, each a radius (how far out) and a height, from the bottom up; Segments sets how smooth it is around, and Angle less than 360 leaves a slice open to show the inside.',
    tips: [
      'Wire a list of numbers into Profile (from a Math or Code node) to animate the shape: a breathing vase.',
      'Segments 4 to 8 gives faceted, low-poly shapes; 64 and up looks perfectly round.',
      'Start and end the profile at radius 0 to close the top and bottom.',
    ],
    pairsWith: ['material-3d', 'transform-3d', 'scene-3d', 'instances-3d'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = ctx.inputs.get('profile')
  const points = parsePoints(wired !== undefined ? wired : ctx.str('profile', DEFAULT_PROFILE), 2)
  const segments = Math.round(Math.min(128, Math.max(3, ctx.num('segments', 32) || 3)))
  const angle = Math.min(360, Math.max(1, ctx.num('angle', 360) || 360))
  // Fewer than two points can't make a surface: a flat disc keeps the node visible and wired.
  const profile = points.length >= 2 ? points : [[0, 0, 0], [0.5, 0, 0]] as Array<[number, number, number]>
  const key = `${JSON.stringify(profile)}|${segments}|${angle}`
  const mesh = updatePrimitiveMesh(
    ctx,
    key,
    () => new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(Math.abs(r), h)), segments, 0, (angle / 180) * Math.PI),
    { side: 'double' },
  )
  const out = new Map<string, unknown>([['object', mesh]])
  if (points.length < 2) out.set('_error', 'Profile needs at least two points (radius, height; radius, height)')
  return out
}

export default defineNode({ definition, executor })
