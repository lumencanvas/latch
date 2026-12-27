import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { getCached, setCached, triggerFired, runModelInference, imageForInference } from '../../shared/ai/shared'
import { isSupportedImageInput } from '@/services/visual/imageData'
import declaration from '@/registry/ai/object-detection/node'

// Declares its model need — `defineNode` derives the populated `model` select + the
// standardized loading/progress/done/error outputs (deduped against those already
// declared) from the globally-injected AI catalog resolver.
export const objectDetectionExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const imageInput = ctx.inputs.get('image')
  const trigger = ctx.inputs.get('trigger')
  const threshold = (ctx.controls.get('threshold') as number) ?? 0.5

  // Cheap type check every frame (for the error/clear paths); the expensive pixel readback
  // happens only on frames that actually start an inference (imageForInference).
  const supported = isSupportedImageInput(imageInput)

  // Run on an explicit trigger or after a frame interval, only with valid image data.
  const currentFrame = ctx.frameCount
  const lastFrame = getCached<number>(`${ctx.nodeId}:lastFrame`, 0)
  const interval = (ctx.controls.get('interval') as number) ?? 60
  const intervalElapsed = !lastFrame || (currentFrame - lastFrame) >= interval
  const fired = triggerFired(ctx.nodeId, trigger) // edge-deduped; a held trigger no longer loops
  const imageData = imageForInference(ctx, 'object-detection', imageInput, fired || intervalElapsed, fired)
  const shouldRun = !!imageData

  const { result, started, state } = runModelInference<unknown[]>(ctx, outputs, {
    task: 'object-detection',
    shouldRun,
    infer: (m) => aiInference.detectObjects(imageData as ImageData, threshold, m),
  })
  if (started) setCached(`${ctx.nodeId}:lastFrame`, currentFrame)

  const objects = result ?? []
  outputs.set('objects', objects)
  outputs.set('count', objects.length)
  if (state !== 'not-loaded' && imageInput && !supported) {
    outputs.set('error', 'Unsupported image input. Wire a Webcam, Image Loader or another texture.')
  }
  return outputs
}

export default defineNode({ ...declaration, executor: objectDetectionExecutor })
