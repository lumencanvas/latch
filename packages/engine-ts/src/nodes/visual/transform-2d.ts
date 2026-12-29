import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { resolveEffectSource, TRANSFORM_FRAGMENT_THREE } from '../../shared/visual/shared'
import declaration from '@/registry/visual/transform-2d/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const texture = resolveEffectSource(ctx.nodeId, getThreeShaderRenderer(), ctx.inputs.get('texture'))?.tex ?? null
  const translateX = (ctx.inputs.get('translateX') as number) ?? (ctx.controls.get('translateX') as number) ?? 0
  const translateY = (ctx.inputs.get('translateY') as number) ?? (ctx.controls.get('translateY') as number) ?? 0
  const rotate = (ctx.inputs.get('rotate') as number) ?? (ctx.controls.get('rotate') as number) ?? 0
  const scaleX = (ctx.inputs.get('scaleX') as number) ?? (ctx.controls.get('scaleX') as number) ?? 1
  const scaleY = (ctx.inputs.get('scaleY') as number) ?? (ctx.controls.get('scaleY') as number) ?? 1
  const pivotX = (ctx.controls.get('pivotX') as number) ?? 0.5
  const pivotY = (ctx.controls.get('pivotY') as number) ?? 0.5

  const outputs = new Map<string, unknown>()

  if (!texture) {
    outputs.set('texture', null)
    return outputs
  }

  const renderer = getThreeShaderRenderer()

  // Get or compile transform shader
  let shader = renderer.getEffectShader('_transform2d')
  if (!shader) {
    const result = renderer.compileEffectShader(TRANSFORM_FRAGMENT_THREE, '_transform2d')
    if ('error' in result) {
      outputs.set('texture', null)
      outputs.set('_error', result.error)
      return outputs
    }
    shader = result
  }

  // Convert rotation from degrees to radians
  const rotateRad = (rotate * Math.PI) / 180

  const { uniforms } = shader
  if (!uniforms) {
    outputs.set('texture', null)
    outputs.set('_error', 'Shader uniforms not initialized')
    return outputs
  }

  uniforms.u_texture.value = texture
  uniforms.u_translate.value.set(translateX, translateY)
  uniforms.u_rotate.value = rotateRad
  uniforms.u_scale.value.set(scaleX, scaleY)
  uniforms.u_pivot.value.set(pivotX, pivotY)

  const resultTexture = renderer.render(shader, [], ctx.nodeId)
  outputs.set('texture', resultTexture)
  return outputs
}

export default defineNode({ ...declaration, executor })
