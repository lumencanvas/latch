import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { runLiveDetection, overlayOptions, type Detection } from '../../shared/ai/shared'
import declaration, { DEFAULT_YOLO_URL } from '@/registry/ai/object-detection-yolo/node'

export const objectDetectionYoloExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const modelUrl = (ctx.controls.get('modelUrl') as string) || DEFAULT_YOLO_URL
  const threshold = (ctx.controls.get('threshold') as number) ?? 0.25
  const iou = (ctx.controls.get('iou') as number) ?? 0.45
  return runLiveDetection(
    ctx,
    (img, onProgress) => aiInference.detectYolo(img, modelUrl, threshold, iou, onProgress) as Promise<Detection[]>,
    overlayOptions(ctx, 30)
  )
}

export default defineNode({ ...declaration, executor: objectDetectionYoloExecutor })
