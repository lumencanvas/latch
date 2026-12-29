import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { updatePrimitiveMesh } from '../../shared/3d/shared'
import declaration from '@/registry/3d/sphere-3d/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const radius = (ctx.inputs.get('radius') as number) ?? (ctx.controls.get('radius') as number) ?? 0.5
  const widthSegments = (ctx.controls.get('widthSegments') as number) ?? 32
  const heightSegments = (ctx.controls.get('heightSegments') as number) ?? 16

  // Geometry is rebuilt only when its params change; color/material/position update in place.
  const mesh = updatePrimitiveMesh(ctx, `${radius}|${widthSegments}|${heightSegments}`, () => new THREE.SphereGeometry(radius, widthSegments, heightSegments))

  const outputs = new Map<string, unknown>()
  outputs.set('object', mesh)
  return outputs
}

export default defineNode({ ...declaration, executor })
