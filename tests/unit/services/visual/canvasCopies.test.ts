import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'
import { ThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'

/** A 2D canvas whose context only counts. */
function canvas(width: number, height: number) {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  const ctx = { clearRect: vi.fn(), drawImage: vi.fn() }
  el.getContext = (() => ctx) as never
  return { el, ctx }
}

function fakeRenderer() {
  const domElement = document.createElement('canvas')
  domElement.width = domElement.height = 512
  const setSize = vi.fn((w: number, h: number) => {
    domElement.width = w
    domElement.height = h
  })
  return { domElement, setSize, setRenderTarget: vi.fn(), setViewport: vi.fn(), render: vi.fn() }
}

describe('pictures copied into 2D canvases', () => {
  it("doesn't make the drawing buffer anew when a preview and an output take turns", () => {
    const gl = fakeRenderer()
    const shaders = new ThreeShaderRenderer(gl as unknown as THREE.WebGLRenderer)
    const drawn = new THREE.CanvasTexture(canvas(1280, 720).el)
    const pixels = new THREE.DataTexture(new Uint8Array(4 * 1280 * 720), 1280, 720)
    const preview = canvas(240, 135)
    const output = canvas(1, 1)
    for (let frame = 0; frame < 5; frame++) {
      shaders.renderToCanvas(drawn, preview.el)
      shaders.blitToCanvas(pixels, output.el)
    }
    expect(gl.setSize).toHaveBeenCalledTimes(1)
    expect(gl.render).toHaveBeenCalledTimes(10)
    // Each reads its own corner of the shared canvas: GL's origin is at the bottom left.
    expect(preview.ctx.drawImage).toHaveBeenLastCalledWith(gl.domElement, 0, 720 - 135, 240, 135, 0, 0, 240, 135)
    expect(output.ctx.drawImage).toHaveBeenLastCalledWith(gl.domElement, 0, 0, 1280, 720, 0, 0, 1280, 720)
  })
})
