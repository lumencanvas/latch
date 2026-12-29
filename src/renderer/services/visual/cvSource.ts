/** A picture for OpenCV: a texture, video, canvas or ImageData read as ImageData, at most 1280 px. */
import * as THREE from 'three'
import { defineLifecycle } from '@/engine/nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'

// Cap CV processing resolution. A high-res source (a 4K image, a 1080p webcam)
// otherwise makes every op allocate full-res Mats and ships more pixels across
// the worker boundary every frame. We downscale the source to this longest-side
// limit; the result texture displays upscaled, which is fine for live visuals.
const CV_MAX_DIM = 1280

function fitDims(w: number, h: number): { w: number; h: number } {
  const m = Math.max(w, h)
  if (m <= CV_MAX_DIM || m <= 0) return { w: Math.max(1, w), h: Math.max(1, h) }
  const s = CV_MAX_DIM / m
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) }
}

// Shared scratch canvas for texture/video readback. Reused across all cv nodes
// (executors run sequentially in topo order, and each readback's ImageData is
// copied out immediately) so we avoid allocating a canvas every frame.
let scratchCanvas: HTMLCanvasElement | null = null
function getScratch(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (!scratchCanvas) scratchCanvas = document.createElement('canvas')
  scratchCanvas.width = width
  scratchCanvas.height = height
  const ctx = scratchCanvas.getContext('2d')
  return ctx ? { canvas: scratchCanvas, ctx } : null
}

// Second canvas, only used to shrink an oversized raw ImageData source (rare).
let imageDataCanvas: HTMLCanvasElement | null = null
function imageDataToCanvas(id: ImageData): HTMLCanvasElement | null {
  if (!imageDataCanvas) imageDataCanvas = document.createElement('canvas')
  imageDataCanvas.width = id.width
  imageDataCanvas.height = id.height
  const c = imageDataCanvas.getContext('2d')
  if (!c) return null
  c.putImageData(id, 0, 0)
  return imageDataCanvas
}

/** Normalize a texture/video/canvas/ImageData source to ImageData, capped to CV_MAX_DIM. */
export function sourceToImageData(source: unknown): ImageData | null {
  if (!source) return null

  // THREE.Texture renders straight into a capped-size scratch (renderToCanvas
  // scales to the canvas), so no full-res intermediate is ever allocated.
  if (source instanceof THREE.Texture) {
    const image = source.image as { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | undefined
    // A video-backed texture renders BLACK until the video has real frames
    // (readyState >= 2, non-zero dimensions). Skip until then so the worker isn't
    // fed an all-black startup frame (mirrors resolveEffectSource in visual.ts).
    if (source.image instanceof HTMLVideoElement && (source.image.readyState < 2 || !source.image.videoWidth)) {
      return null
    }
    const { w, h } = fitDims(image?.width || image?.videoWidth || 512, image?.height || image?.videoHeight || 512)
    const scratch = getScratch(w, h)
    if (!scratch) return null
    getThreeShaderRenderer().renderToCanvas(source, scratch.canvas)
    return scratch.ctx.getImageData(0, 0, w, h)
  }

  // Resolve a drawable source + its native size.
  let drawable: CanvasImageSource | null = null
  let nativeW = 0
  let nativeH = 0
  if (source instanceof ImageData) {
    const fit = fitDims(source.width, source.height)
    if (fit.w === source.width && fit.h === source.height) return source // already within cap
    drawable = imageDataToCanvas(source)
    nativeW = source.width
    nativeH = source.height
  } else if (source instanceof HTMLCanvasElement) {
    drawable = source
    nativeW = source.width
    nativeH = source.height
  } else if (source instanceof HTMLVideoElement) {
    drawable = source
    nativeW = source.videoWidth || source.width || 640
    nativeH = source.videoHeight || source.height || 480
  }
  if (!drawable) return null

  const { w, h } = fitDims(nativeW, nativeH)
  const scratch = getScratch(w, h)
  if (!scratch) return null
  scratch.ctx.drawImage(drawable, 0, 0, w, h) // scales down to the cap
  return scratch.ctx.getImageData(0, 0, w, h)
}

// Every OpenCV node reads through these two canvases; Stop lets them go.
defineLifecycle({
  label: 'cv-source',
  gc: () => {},
  disposeAll: () => {
    if (scratchCanvas) {
      scratchCanvas.width = 0
      scratchCanvas.height = 0
      scratchCanvas = null
    }
    if (imageDataCanvas) {
      imageDataCanvas.width = 0
      imageDataCanvas.height = 0
      imageDataCanvas = null
    }
  },
})
