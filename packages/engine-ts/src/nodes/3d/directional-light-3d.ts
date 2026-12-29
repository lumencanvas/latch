import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { getOrCreateLight, updateLight, wiredColorHex } from '../../shared/3d/shared'
import declaration from '@/registry/3d/directional-light-3d/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const colorHex = wiredColorHex(ctx.inputs.get('color')) ?? (ctx.controls.get('color') as string) ?? '#ffffff'
  const intensity = (ctx.inputs.get('intensity') as number) ?? (ctx.controls.get('intensity') as number) ?? 1
  const castShadow = (ctx.controls.get('castShadow') as boolean) ?? true

  const posX = (ctx.inputs.get('posX') as number) ?? (ctx.controls.get('posX') as number) ?? 5
  const posY = (ctx.inputs.get('posY') as number) ?? (ctx.controls.get('posY') as number) ?? 5
  const posZ = (ctx.inputs.get('posZ') as number) ?? (ctx.controls.get('posZ') as number) ?? 5

  // Cached per node and updated in place. A new light per frame allocated a fresh 1024²
  // shadow map each frame that was never disposed. Shadow camera is always configured, so
  // toggling Cast Shadow later gets the same frustum.
  const light = getOrCreateLight(ctx.nodeId, THREE.DirectionalLight, () =>
    getThreeRenderer().createDirectionalLight(0xffffff, 1, [posX, posY, posZ], true)
  )
  updateLight(light, colorHex, intensity)
  light.position.set(posX, posY, posZ)
  light.castShadow = castShadow

  const outputs = new Map<string, unknown>()
  outputs.set('light', light)
  outputs.set('object', light)
  return outputs
}

export default defineNode({ ...declaration, executor })
