/**
 * Asynchronous GPU read-back (node parity plan, 1.2) for small targets: Analyze Image and
 * Pixel At. `readPixels` into a WebGL2 pixel-pack buffer returns at once; a fence says when the
 * GPU has written it, and only then are the bytes copied out. The result arrives a frame or two
 * later instead of stalling the frame the way a plain `readPixels` does. One read is in flight
 * per reader. Without WebGL2 it falls back to a synchronous read, which is cheap at these sizes.
 */
import type * as THREE from 'three'

export interface AsyncReader {
  /** Start reading `target` (w × h RGBA) unless a read is already in flight. */
  read(target: THREE.WebGLRenderTarget): void
  /** The bytes of the last finished read, once; null while nothing new is ready. */
  poll(): Uint8Array | null
  dispose(): void
}

export function createAsyncReader(webgl: THREE.WebGLRenderer, w: number, h: number): AsyncReader {
  const gl = webgl.getContext() as WebGL2RenderingContext
  const bytes = w * h * 4
  const isWebGL2 = typeof (gl as Partial<WebGL2RenderingContext>).fenceSync === 'function'

  if (!isWebGL2) {
    let ready: Uint8Array | null = null
    return {
      read(target) {
        const out = new Uint8Array(bytes)
        webgl.readRenderTargetPixels(target, 0, 0, w, h, out)
        ready = out
      },
      poll() {
        const r = ready
        ready = null
        return r
      },
      dispose() {
        ready = null
      },
    }
  }

  const pbo = gl.createBuffer()
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo)
  gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ)
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
  let fence: WebGLSync | null = null

  return {
    read(target) {
      if (fence) return
      const previous = webgl.getRenderTarget()
      webgl.setRenderTarget(target)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      gl.flush()
      webgl.setRenderTarget(previous)
    },
    poll() {
      if (!fence) return null
      const status = gl.clientWaitSync(fence, 0, 0)
      if (status === gl.TIMEOUT_EXPIRED || status === gl.WAIT_FAILED) return null
      gl.deleteSync(fence)
      fence = null
      const out = new Uint8Array(bytes)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo)
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
      return out
    },
    dispose() {
      if (fence) gl.deleteSync(fence)
      fence = null
      gl.deleteBuffer(pbo)
    },
  }
}
