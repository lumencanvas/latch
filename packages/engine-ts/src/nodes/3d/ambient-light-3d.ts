import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { getOrCreateLight, updateLight, wiredColorHex } from '../../shared/3d/shared'
import declaration from '@/registry/3d/ambient-light-3d/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const colorHex = wiredColorHex(ctx.inputs.get('color')) ?? (ctx.controls.get('color') as string) ?? '#ffffff'
  const intensity = (ctx.inputs.get('intensity') as number) ?? (ctx.controls.get('intensity') as number) ?? 0.5

  // Cached per node and updated in place (was a new light every frame)
  const light = getOrCreateLight(ctx.nodeId, THREE.AmbientLight, () => getThreeRenderer().createAmbientLight())
  updateLight(light, colorHex, intensity)

  const outputs = new Map<string, unknown>()
  outputs.set('light', light)
  outputs.set('object', light)
  return outputs
}

export default defineNode({ ...declaration, executor })
