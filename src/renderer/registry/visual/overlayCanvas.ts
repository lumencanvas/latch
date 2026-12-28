/**
 * Shared plumbing for nodes that draw a 2D overlay over a video frame (Blob Tracker, Tracking
 * Overlay): turn whatever arrives on a texture port into something drawImage() accepts, and keep
 * one output canvas + THREE texture per node.
 */
import type * as THREE from 'three'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { convertToImageData } from '@/services/visual/imageData'

export interface OverlaySurface {
  /** The node drawing on it, which names its texture (`texture.name`). */
  owner: string
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  texture: THREE.Texture | null
  /** Scratch canvas for sources that have no drawable image (render targets). */
  scratch: HTMLCanvasElement | null
}

const isDrawable = (v: unknown): v is CanvasImageSource =>
  (typeof HTMLCanvasElement !== 'undefined' && v instanceof HTMLCanvasElement) ||
  (typeof HTMLImageElement !== 'undefined' && v instanceof HTMLImageElement) ||
  (typeof HTMLVideoElement !== 'undefined' && v instanceof HTMLVideoElement) ||
  (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap)

/** Pixel size of a drawable (0 when it has no frame yet). */
export function sizeOf(src: CanvasImageSource): { w: number; h: number } {
  if (src instanceof HTMLVideoElement) return { w: src.videoWidth, h: src.videoHeight }
  if (src instanceof HTMLImageElement) return { w: src.naturalWidth, h: src.naturalHeight }
  const s = src as { width?: number; height?: number }
  return { w: Number(s.width) || 0, h: Number(s.height) || 0 }
}

/**
 * A drawable for a texture-port value: a video/canvas/image directly, a THREE texture's own image
 * when it has one, otherwise the texture copied onto the surface's scratch canvas. That copy stays
 * on the GPU for a texture that has a size (a render's): reading a 1280 × 720 one back held up the
 * page for 10 ms a frame.
 */
export function drawableOf(input: unknown, surface: Pick<OverlaySurface, 'scratch'>): CanvasImageSource | null {
  if (!input) return null
  if (isDrawable(input)) return sizeOf(input).w > 0 ? input : null
  const img = (input as { image?: unknown }).image
  if (isDrawable(img) && sizeOf(img).w > 0) return img
  const size = img as { width?: number; height?: number } | null | undefined
  const sized = (input as THREE.Texture).isTexture && Number(size?.width) > 0 && Number(size?.height) > 0
  const data = sized ? null : convertToImageData(input)
  if (!sized && !data?.width) return null
  const scratch = (surface.scratch ??= document.createElement('canvas'))
  if (!data) return getThreeShaderRenderer().drawable(input as THREE.Texture, scratch)
  scratch.width = data.width
  scratch.height = data.height
  scratch.getContext('2d')?.putImageData(data, 0, 0)
  return scratch
}

/** A node's output canvas; `owner` is the node's id. */
export function createSurface(owner: string): OverlaySurface {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 480
  return { owner, canvas, ctx: canvas.getContext('2d')!, texture: null, scratch: null }
}

/** Size the output canvas to the source (capped so a 4K camera stays cheap). */
export function fitSurface(surface: OverlaySurface, w: number, h: number, maxW = 1280): void {
  const scale = w > maxW ? maxW / w : 1
  const cw = Math.max(1, Math.round(w * scale))
  const ch = Math.max(1, Math.round(h * scale))
  if (surface.canvas.width !== cw || surface.canvas.height !== ch) {
    surface.canvas.width = cw
    surface.canvas.height = ch
  }
}

/** Upload the canvas to the node's texture (created on first use). */
export function publish(surface: OverlaySurface): THREE.Texture {
  const renderer = getThreeShaderRenderer()
  if (surface.texture) renderer.updateTexture(surface.texture, surface.canvas)
  else surface.texture = renderer.createTexture(surface.canvas, surface.owner)
  return surface.texture
}

export function disposeSurface(surface: OverlaySurface): void {
  try { surface.texture?.dispose() } catch { /* ignore */ }
  surface.texture = null
  surface.canvas.width = 0
  surface.canvas.height = 0
  if (surface.scratch) { surface.scratch.width = 0; surface.scratch.height = 0 }
}

/** Small monospace label with a dark backing so it reads on any frame. */
export function techLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, size = 11): void {
  ctx.font = `${size}px ui-monospace, SFMono-Regular, Menlo, monospace`
  const w = ctx.measureText(text).width
  ctx.fillStyle = 'rgba(0,0,0,0.55)'
  ctx.fillRect(x - 2, y - size, w + 4, size + 4)
  ctx.fillStyle = color
  ctx.fillText(text, x, y)
}
