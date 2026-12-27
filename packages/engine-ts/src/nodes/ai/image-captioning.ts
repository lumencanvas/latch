import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { getCached, setCached, triggerFired, runModelInference, imageForInference } from '../../shared/ai/shared'
import { isSupportedImageInput } from '@/services/visual/imageData'
import { askEndpoint, noEndpointMessage, visionEndpoint } from '../../executors/chatEngines'
import declaration from '@/registry/ai/image-captioning/node'

const CAPTION_QUESTION = 'Describe this image in one sentence.'

// Declares its model need — `defineNode` derives the populated `model` select + the
// standardized loading/progress/done/error outputs (deduped against those already
// declared) from the globally-injected AI catalog resolver.
export const imageCaptioningExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const imageInput = ctx.inputs.get('image')
  const trigger = ctx.inputs.get('trigger')

  // Cheap type check every frame (for the error/clear paths); the expensive pixel readback
  // happens only on frames that actually start an inference (imageForInference).
  const supported = isSupportedImageInput(imageInput)

  // Run on an explicit trigger or after a frame interval, only with valid image data.
  const currentFrame = ctx.frameCount
  const lastFrame = getCached<number>(`${ctx.nodeId}:lastFrame`, 0)
  const interval = (ctx.controls.get('interval') as number) ?? 120
  const intervalElapsed = !lastFrame || (currentFrame - lastFrame) >= interval
  const fired = triggerFired(ctx.nodeId, trigger) // edge-deduped; a held trigger no longer loops
  const { remote, handle } = visionEndpoint(ctx)
  const imageData = imageForInference(ctx, 'image-to-text', imageInput, fired || intervalElapsed, fired, remote)
  const shouldRun = !!imageData && (!remote || !!handle)

  const { result, started, state } = runModelInference<string>(ctx, outputs, {
    task: 'image-to-text',
    shouldRun,
    remote,
    infer: (modelId) => (remote && handle ? askEndpoint(ctx.nodeId, handle, imageData, CAPTION_QUESTION, 96) : aiInference.captionImage(imageData as ImageData, modelId)),
  })
  if (remote && !handle) outputs.set('error', noEndpointMessage(ctx))
  if (started) setCached(`${ctx.nodeId}:lastFrame`, currentFrame)

  outputs.set('caption', result ?? '')
  // A bad/absent image (once the model is loaded) clears the stale caption — the original
  // cleared caption unconditionally on any `!imageData`. The error only flags a *present*
  // unsupported input; an absent image is not an error ("model not loaded" wins while unloaded).
  if (state !== 'not-loaded' && !supported) {
    outputs.set('caption', '')
    if (imageInput) {
      outputs.set('error', 'Unsupported image input. Wire a Webcam, Image Loader or another texture.')
    }
  }
  return outputs
}

export default defineNode({ ...declaration, executor: imageCaptioningExecutor })
