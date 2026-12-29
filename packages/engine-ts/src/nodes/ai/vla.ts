import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { getCached, setCached, triggerFired, runModelInference, imageForInference } from '../../shared/ai/shared'
import { isSupportedImageInput } from '@/services/visual/imageData'
import { askEndpoint, noEndpointMessage, visionEndpoint } from '../../executors/chatEngines'
import declaration from '@/registry/ai/vla/node'

export const vlaExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const imageInput = ctx.inputs.get('image')
  const trigger = ctx.inputs.get('trigger')
  const instruction =
    (ctx.inputs.get('instruction') as string) || (ctx.controls.get('instruction') as string) || ''
  const maxTokens = Math.floor((ctx.controls.get('maxTokens') as number) ?? 64)

  // Cheap type check every frame (for the error/clear paths); the expensive pixel readback
  // happens only on frames that actually start an inference (imageForInference).
  const supported = isSupportedImageInput(imageInput)

  // Run on an explicit trigger or every `interval` frames (VLA is expensive).
  const currentFrame = ctx.frameCount
  const lastFrame = getCached<number>(`${ctx.nodeId}:lastFrame`, 0)
  const interval = (ctx.controls.get('interval') as number) ?? 120
  const intervalElapsed = !lastFrame || (currentFrame - lastFrame) >= interval
  const fired = triggerFired(ctx.nodeId, trigger) // edge-deduped; a held trigger no longer loops
  const { remote, handle } = visionEndpoint(ctx)
  const imageData = imageForInference(ctx, 'image-text-to-text', imageInput, fired || intervalElapsed, fired, remote)
  const shouldRun = !!imageData && (!remote || !!handle)

  const { result, started, state } = runModelInference<string>(ctx, outputs, {
    task: 'image-text-to-text',
    shouldRun,
    notLoadedMessage: 'Model not loaded. Open AI Model Manager → Vision-Language (VLA) → Load.',
    remote,
    infer: (m) =>
      remote && handle
        ? askEndpoint(ctx.nodeId, handle, imageData, instruction, maxTokens)
        : aiInference.visionAction(imageData as ImageData, instruction, { modelId: m, maxNewTokens: maxTokens }),
  })
  if (remote && !handle) outputs.set('error', noEndpointMessage(ctx))
  if (started) setCached(`${ctx.nodeId}:lastFrame`, currentFrame)

  outputs.set('action', result ?? '')
  // A bad/absent image (model loaded) clears the stale action — the original cleared it via
  // emit('', false). Leaving it latched could drive a policy off a frame that no longer exists.
  if (state !== 'not-loaded' && !supported) {
    outputs.set('action', '')
    if (imageInput) {
      outputs.set('error', 'Unsupported image input. Wire a Webcam, Image Loader or another texture.')
    }
  }
  return outputs
}

export default defineNode({ ...declaration, executor: vlaExecutor })
