import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { updatePrimitiveMesh } from '../../shared/3d/shared'
import declaration from '@/registry/3d/torus-3d/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const radius = (ctx.inputs.get('radius') as number) ?? (ctx.controls.get('radius') as number) ?? 0.5
  const tube = (ctx.inputs.get('tube') as number) ?? (ctx.controls.get('tube') as number) ?? 0.2
  const radialSegments = (ctx.controls.get('radialSegments') as number) ?? 16
  const tubularSegments = (ctx.controls.get('tubularSegments') as number) ?? 100

  // Geometry is rebuilt only when its params change; color/material/position update in place.
  const mesh = updatePrimitiveMesh(ctx, `${radius}|${tube}|${radialSegments}|${tubularSegments}`, () => new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments))

  const outputs = new Map<string, unknown>()
  outputs.set('object', mesh)
  return outputs
}

export default defineNode({ ...declaration, executor })
