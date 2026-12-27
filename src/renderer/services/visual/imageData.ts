/** A node's picture as ImageData, whatever kind of picture it is. */
import * as THREE from 'three'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'

/**
 * Type guards for image input types
 */
export function isImageData(input: unknown): input is ImageData {
  return input instanceof ImageData
}

export function isHTMLCanvasElement(input: unknown): input is HTMLCanvasElement {
  return input instanceof HTMLCanvasElement
}

export function isHTMLVideoElement(input: unknown): input is HTMLVideoElement {
  return input instanceof HTMLVideoElement
}

export function isWebGLTexture(input: unknown): input is WebGLTexture {
  // WebGLTexture doesn't have a global constructor in all environments
  // Use ThreeShaderRenderer's context to check (avoids creating extra WebGL contexts)
  if (!input || typeof input !== 'object') return false
  // Quick check: THREE.Texture is not a WebGLTexture
  if (input instanceof THREE.Texture) return false
  try {
    const renderer = getThreeShaderRenderer()
    const gl = renderer.getContext()
    return gl !== null && gl.isTexture(input as WebGLTexture)
  } catch {
    return false
  }
}

export function isThreeTexture(input: unknown): input is THREE.Texture {
  return input instanceof THREE.Texture
}

/**
 * Convert WebGLTexture to ImageData (legacy fallback)
 * Uses ThreeShaderRenderer's context to avoid creating extra WebGL contexts
 */
export function webglTextureToImageData(texture: WebGLTexture): ImageData | null {
  try {
    const renderer = getThreeShaderRenderer()
    const gl = renderer.getContext()
    if (!gl) return null

    const canvas = renderer.getCanvas()
    const width = canvas.width
    const height = canvas.height

    // Create a framebuffer to read the texture
    const fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)

    // Check framebuffer status
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.deleteFramebuffer(fbo)
      return null
    }

    // Read pixels from texture
    const pixels = new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)

    // Clean up
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(fbo)

    // WebGL texture is upside down, need to flip vertically
    const flipped = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++) {
      const srcRow = (height - 1 - y) * width * 4
      const dstRow = y * width * 4
      flipped.set(pixels.subarray(srcRow, srcRow + width * 4), dstRow)
    }

    return new ImageData(new Uint8ClampedArray(flipped), width, height)
  } catch (err) {
    console.error('[AI] Failed to convert WebGLTexture to ImageData:', err)
    return null
  }
}

// One reusable detached scratch canvas for texture/video → ImageData readback. Each call used to
// allocate a fresh canvas (+ 2D context); getImageData() returns a COPY, so sharing is safe.
let scratch2D: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null

/** The shared scratch canvas, sized (and thereby cleared) to `width`×`height`. */
export function getScratchCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (!scratch2D) {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    scratch2D = { canvas, ctx }
  }
  // Assigning width/height always clears the bitmap, so a skipped draw can't leak the previous
  // conversion's pixels into this one.
  scratch2D.canvas.width = width
  scratch2D.canvas.height = height
  return scratch2D
}

/**
 * Convert THREE.Texture to ImageData
 */
export function threeTextureToImageData(texture: THREE.Texture): ImageData | null {
  try {
    const renderer = getThreeShaderRenderer()

    // Get texture dimensions (texture.image is typed `{}` in @types/three 0.184).
    // Prefer the source's real size — a video element reports 0 for width/height but
    // exposes videoWidth/videoHeight. Falling back to a square 512 squished non-square
    // feeds (e.g. a 640×480 webcam), distorting both the detection input and the
    // annotated overlay; honoring the true aspect keeps boxes aligned.
    const image = texture.image as
      | { width?: number; height?: number; videoWidth?: number; videoHeight?: number }
      | undefined
    const width = image?.width || image?.videoWidth || 512
    const height = image?.height || image?.videoHeight || 512

    const target = getScratchCanvas(width, height)
    if (!target) return null

    // Use ThreeShaderRenderer to render the texture to canvas
    renderer.renderToCanvas(texture, target.canvas)

    return target.ctx.getImageData(0, 0, width, height)
  } catch (err) {
    console.error('[AI] Failed to convert THREE.Texture to ImageData:', err)
    return null
  }
}

/**
 * Convert HTMLVideoElement to ImageData
 */
export function videoElementToImageData(video: HTMLVideoElement): ImageData | null {
  try {
    const width = video.videoWidth || video.width || 640
    const height = video.videoHeight || video.height || 480

    const target = getScratchCanvas(width, height)
    if (!target) return null

    target.ctx.drawImage(video, 0, 0, width, height)
    return target.ctx.getImageData(0, 0, width, height)
  } catch (err) {
    console.error('[AI] Failed to convert HTMLVideoElement to ImageData:', err)
    return null
  }
}

/**
 * Convert HTMLCanvasElement to ImageData
 */
export function canvasElementToImageData(canvas: HTMLCanvasElement): ImageData | null {
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    return ctx.getImageData(0, 0, canvas.width, canvas.height)
  } catch (err) {
    console.error('[AI] Failed to convert HTMLCanvasElement to ImageData:', err)
    return null
  }
}

/** Cheap type check (no pixel readback): is `input` something convertToImageData accepts? */
export function isSupportedImageInput(input: unknown): boolean {
  if (!input) return false
  return (
    isImageData(input) ||
    isHTMLCanvasElement(input) ||
    isHTMLVideoElement(input) ||
    isThreeTexture(input) ||
    isWebGLTexture(input)
  )
}

/**
 * Convert any supported image input to ImageData for AI processing
 * Supports: ImageData, HTMLCanvasElement, HTMLVideoElement, THREE.Texture, WebGLTexture
 */
export function convertToImageData(input: unknown): ImageData | null {
  if (!input) return null

  // Already ImageData - return as-is
  if (isImageData(input)) {
    return input
  }

  // HTMLCanvasElement - extract ImageData
  if (isHTMLCanvasElement(input)) {
    return canvasElementToImageData(input)
  }

  // HTMLVideoElement - draw to canvas, extract ImageData
  if (isHTMLVideoElement(input)) {
    return videoElementToImageData(input)
  }

  // THREE.Texture - render to canvas, extract ImageData (preferred format)
  if (isThreeTexture(input)) {
    return threeTextureToImageData(input)
  }

  // WebGLTexture (legacy) - read pixels via framebuffer
  if (isWebGLTexture(input)) {
    return webglTextureToImageData(input as WebGLTexture)
  }

  // Unknown type
  console.warn('[AI] Unknown image input type:', typeof input, input)
  return null
}
