import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { updatePrimitiveMesh } from '../../shared/3d/shared'
import { parsePoints } from '../../shared/3d/points'
import declaration, { DEFAULT_PROFILE } from '@/registry/3d/lathe-3d/node'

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

export default defineNode({ ...declaration, executor })
