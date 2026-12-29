import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { getOrCreateLight, updateLight, wiredColorHex } from '../../shared/3d/shared'
import declaration from '@/registry/3d/spot-light-3d/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const colorHex = wiredColorHex(ctx.inputs.get('color')) ?? (ctx.controls.get('color') as string) ?? '#ffffff'
  const intensity = (ctx.inputs.get('intensity') as number) ?? (ctx.controls.get('intensity') as number) ?? 1
  const distance = (ctx.controls.get('distance') as number) ?? 0
  const angle = (ctx.controls.get('angle') as number) ?? 30 // degrees
  const penumbra = (ctx.controls.get('penumbra') as number) ?? 0.1
  const decay = (ctx.controls.get('decay') as number) ?? 2
  const castShadow = (ctx.controls.get('castShadow') as boolean) ?? true

  const posX = (ctx.inputs.get('posX') as number) ?? (ctx.controls.get('posX') as number) ?? 0
  const posY = (ctx.inputs.get('posY') as number) ?? (ctx.controls.get('posY') as number) ?? 5
  const posZ = (ctx.inputs.get('posZ') as number) ?? (ctx.controls.get('posZ') as number) ?? 0

  const targetX = (ctx.controls.get('targetX') as number) ?? 0
  const targetY = (ctx.controls.get('targetY') as number) ?? 0
  const targetZ = (ctx.controls.get('targetZ') as number) ?? 0

  const angleRad = THREE.MathUtils.degToRad(angle)

  // Cached per node and updated in place (was a new light + shadow map every frame)
  const light = getOrCreateLight(ctx.nodeId, THREE.SpotLight, () =>
    getThreeRenderer().createSpotLight(0xffffff, 1, distance, angleRad, penumbra, decay, [posX, posY, posZ], [targetX, targetY, targetZ], true)
  )
  updateLight(light, colorHex, intensity)
  light.distance = distance
  light.angle = angleRad
  light.penumbra = penumbra
  light.decay = decay
  light.position.set(posX, posY, posZ)
  light.castShadow = castShadow
  // The target is never added to a scene, so three never refreshes its matrixWorld and the
  // spot always aimed at the origin regardless of Target X/Y/Z. Update it explicitly.
  light.target.position.set(targetX, targetY, targetZ)
  light.target.updateMatrixWorld()

  const outputs = new Map<string, unknown>()
  outputs.set('light', light)
  outputs.set('object', light)
  return outputs
}

export default defineNode({ ...declaration, executor })
