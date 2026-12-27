import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { webcamCapture } from '@/services/visual/WebcamCapture'
import { defineNodeState } from '@/engine/nodeState'
import { nodeTextures } from '../../shared/visual/shared'
import declaration from '@/registry/visual/webcam/node'

/** Last failed webcam start (shared capture singleton), for retry back-off. */
let startFailure: { deviceId: string; at: number } | null = null
const START_RETRY_MS = 3000

/**
 * The Webcam nodes using the shared camera. It used to stay on forever once started (camera
 * light included); now the last node to stop or be deleted turns it off.
 */
const camerasInUse = new Set<string>()
export const webcamUseState = defineNodeState<true>({
  label: 'webcam',
  dispose: (_s, nodeId) => {
    camerasInUse.delete(nodeId)
    if (camerasInUse.size === 0) {
      webcamCapture.stop()
      // Stop clears the back-off: Play asks for the camera again at once.
      startFailure = null
    }
  },
})

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const enabled = (ctx.controls.get('enabled') as boolean) ?? true
  const deviceId = ctx.controls.get('device') as string | undefined

  if (!enabled) {
    // Turning the node off lets go of the camera too.
    webcamUseState.delete(ctx.nodeId)
    const outputs = new Map<string, unknown>()
    outputs.set('texture', null)
    outputs.set('video', null)
    return outputs
  }
  if (!webcamUseState.has(ctx.nodeId)) {
    camerasInUse.add(ctx.nodeId)
    webcamUseState.set(ctx.nodeId, true)
  }

  // Start webcam if not already. A failed start (denied / no device) used to be retried — and
  // awaited, stalling the frame — EVERY frame. Back off per device instead.
  if (!webcamCapture.isCapturing) {
    const now = Date.now()
    if (startFailure && startFailure.deviceId === (deviceId ?? '') && now - startFailure.at < START_RETRY_MS) {
      const outputs = new Map<string, unknown>()
      outputs.set('texture', null)
      outputs.set('video', null)
      outputs.set('_error', 'Webcam access denied')
      return outputs
    }
    try {
      await webcamCapture.start(deviceId)
      startFailure = null
    } catch {
      startFailure = { deviceId: deviceId ?? '', at: Date.now() }
      const outputs = new Map<string, unknown>()
      outputs.set('texture', null)
      outputs.set('video', null)
      outputs.set('_error', 'Webcam access denied')
      return outputs
    }
  }

  const video = webcamCapture.getVideo()
  if (!video) {
    const outputs = new Map<string, unknown>()
    outputs.set('texture', null)
    outputs.set('video', null)
    return outputs
  }

  // Get or create THREE.Texture for this node
  const threeRenderer = getThreeShaderRenderer()
  let texture = nodeTextures.get(ctx.nodeId)

  if (!texture) {
    texture = threeRenderer.createTexture(video, ctx.nodeId)
    nodeTextures.set(ctx.nodeId, texture)
  } else {
    // Update texture with current frame
    threeRenderer.updateTexture(texture, video)
  }

  const outputs = new Map<string, unknown>()
  outputs.set('texture', texture)
  outputs.set('video', video)
  outputs.set('width', video.videoWidth)
  outputs.set('height', video.videoHeight)
  return outputs
}

export default defineNode({ ...declaration, executor })
