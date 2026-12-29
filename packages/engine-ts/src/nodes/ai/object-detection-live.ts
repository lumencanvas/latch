import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { runLiveDetection, overlayOptions, type Detection } from '../../shared/ai/shared'
import declaration from '@/registry/ai/object-detection-live/node'

export const objectDetectionLiveExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const modelId = (ctx.controls.get('model') as string) || 'Xenova/yolos-tiny'
  const threshold = (ctx.controls.get('threshold') as number) ?? 0.5
  return runLiveDetection(
    ctx,
    (img) => aiInference.detectObjects(img, threshold, modelId) as Promise<Detection[]>,
    { ...overlayOptions(ctx, 20), need: { task: 'object-detection', modelId } },
  )
}

export default defineNode({ ...declaration, executor: objectDetectionLiveExecutor })
