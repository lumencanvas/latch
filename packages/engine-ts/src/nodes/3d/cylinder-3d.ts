import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { updatePrimitiveMesh } from '../../shared/3d/shared'
import declaration from '@/registry/3d/cylinder-3d/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const radiusTop = (ctx.inputs.get('radiusTop') as number) ?? (ctx.controls.get('radiusTop') as number) ?? 0.5
  const radiusBottom = (ctx.inputs.get('radiusBottom') as number) ?? (ctx.controls.get('radiusBottom') as number) ?? 0.5
  const height = (ctx.inputs.get('height') as number) ?? (ctx.controls.get('height') as number) ?? 1
  const radialSegments = (ctx.controls.get('radialSegments') as number) ?? 32

  // Geometry is rebuilt only when its params change; color/material/position update in place.
  const mesh = updatePrimitiveMesh(ctx, `${radiusTop}|${radiusBottom}|${height}|${radialSegments}`, () => new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments))

  const outputs = new Map<string, unknown>()
  outputs.set('object', mesh)
  return outputs
}

export default defineNode({ ...declaration, executor })
