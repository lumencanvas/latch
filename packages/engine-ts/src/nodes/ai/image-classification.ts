import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { getCached, setCached, triggerFired, runModelInference, imageForInference } from '../../shared/ai/shared'
import { isSupportedImageInput } from '@/services/visual/imageData'
import declaration from '@/registry/ai/image-classification/node'

// Declares its model need — `defineNode` derives the populated `model` select + the
// standardized loading/progress/done/error outputs (deduped against those already
// declared) from the globally-injected AI catalog resolver.
export const imageClassificationExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const imageInput = ctx.inputs.get('image')
  const trigger = ctx.inputs.get('trigger')
  const topK = (ctx.controls.get('topK') as number) ?? 5

  // Cheap type check every frame (for the error/clear paths); the expensive pixel readback
  // happens only on frames that actually start an inference (imageForInference).
  const supported = isSupportedImageInput(imageInput)

  // Run on an explicit trigger or after a frame interval, only with valid image data.
  const currentFrame = ctx.frameCount
  const lastFrame = getCached<number>(`${ctx.nodeId}:lastFrame`, 0)
  const interval = (ctx.controls.get('interval') as number) ?? 60
  const intervalElapsed = !lastFrame || (currentFrame - lastFrame) >= interval
  const fired = triggerFired(ctx.nodeId, trigger) // edge-deduped; a held trigger no longer loops
  const imageData = imageForInference(ctx, 'image-classification', imageInput, fired || intervalElapsed, fired)
  const shouldRun = !!imageData

  const { result, started, state } = runModelInference<Array<{ label: string; score: number }>>(ctx, outputs, {
    task: 'image-classification',
    shouldRun,
    infer: (modelId) => aiInference.classifyImage(imageData as ImageData, topK, modelId),
  })
  if (started) setCached(`${ctx.nodeId}:lastFrame`, currentFrame)

  const labels = result ?? []
  outputs.set('labels', labels)
  outputs.set('topLabel', labels[0]?.label ?? '')
  outputs.set('topScore', labels[0]?.score ?? 0)
  // A present-but-unconvertible image is a node input error (distinct from "no input").
  // Only when the model is loaded — otherwise "model not loaded" takes precedence.
  if (state !== 'not-loaded' && imageInput && !supported) {
    outputs.set('error', 'Unsupported image input. Wire a Webcam, Image Loader or another texture.')
  }
  return outputs
}

export default defineNode({ ...declaration, executor: imageClassificationExecutor })
