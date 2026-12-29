import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { cameras } from '@/services/visual/cameras'
import { shareDevices } from '../../shared/devices'
import { nodeTextures } from '../../shared/visual/shared'
import declaration from '@/registry/visual/webcam/node'

const shared = shareDevices('webcam', cameras)

function nothing(error?: string): Map<string, unknown> {
  const outputs = new Map<string, unknown>([['texture', null], ['video', null]])
  if (error) outputs.set('_error', error)
  return outputs
}

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  if (!((ctx.controls.get('enabled') as boolean) ?? true)) {
    shared.release(ctx.nodeId)
    return nothing()
  }
  const video = await shared.use(ctx.nodeId, ctx.controls.get('device'))
  if (!video) return nothing('Webcam access denied')

  const renderer = getThreeShaderRenderer()
  let texture = nodeTextures.get(ctx.nodeId)
  if (texture) renderer.updateTexture(texture, video)
  else nodeTextures.set(ctx.nodeId, (texture = renderer.createTexture(video, ctx.nodeId)))

  return new Map<string, unknown>([
    ['texture', texture],
    ['video', video],
    ['width', video.videoWidth],
    ['height', video.videoHeight],
  ])
}

export default defineNode({ ...declaration, executor })
