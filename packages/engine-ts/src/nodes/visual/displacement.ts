import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { resolveEffectSource, DISPLACEMENT_FRAGMENT_THREE } from '../../shared/visual/shared'
import declaration from '@/registry/visual/displacement/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const texture = resolveEffectSource(ctx.nodeId, getThreeShaderRenderer(), ctx.inputs.get('texture'))?.tex ?? null
  // The map goes through the same video→canvas resolution as the source (a webcam/video map
  // sampled BLACK otherwise). Own `::disp` key so it doesn't share the source's scratch canvas.
  const displacementMap = ctx.inputs.get('displacement')
    ? resolveEffectSource(`${ctx.nodeId}::disp`, getThreeShaderRenderer(), ctx.inputs.get('displacement'))?.tex ?? null
    : null
  const strength = (ctx.inputs.get('strength') as number) ?? (ctx.controls.get('strength') as number) ?? 0.1

  const channelStr = (ctx.controls.get('channel') as string) ?? 'rg'
  // 'rgb' was offered in the select but missing here, so it silently behaved as 'rg'.
  const channelMap: Record<string, number> = { r: 0, g: 1, b: 2, rg: 3, rgb: 4 }
  const channel = channelMap[channelStr] ?? 3

  const outputs = new Map<string, unknown>()

  if (!texture) {
    outputs.set('texture', null)
    return outputs
  }

  // If no displacement map, pass through
  if (!displacementMap) {
    outputs.set('texture', texture)
    return outputs
  }

  const renderer = getThreeShaderRenderer()

  // Get or compile displacement shader
  let shader = renderer.getEffectShader('_displacement')
  if (!shader) {
    const result = renderer.compileEffectShader(DISPLACEMENT_FRAGMENT_THREE, '_displacement')
    if ('error' in result) {
      outputs.set('texture', null)
      outputs.set('_error', result.error)
      return outputs
    }
    shader = result
  }

  const { uniforms } = shader
  if (!uniforms) {
    outputs.set('texture', null)
    outputs.set('_error', 'Shader uniforms not initialized')
    return outputs
  }

  uniforms.u_texture.value = texture
  uniforms.u_displacement.value = displacementMap
  uniforms.u_strength.value = strength
  uniforms.u_channel.value = channel

  const resultTexture = renderer.render(shader, [], ctx.nodeId)
  outputs.set('texture', resultTexture)
  return outputs
}

export default defineNode({ ...declaration, executor })
