/**
 * A page node's canvas as the Rust nodes take a picture: a texture. A TypeScript node's texture
 * output may be a `<canvas>` (Render 3D's, the emulator's), which each TypeScript node that reads
 * one uploads itself; the Rust nodes have textures only. So it is made one here, where a page
 * node's outputs go into the core, and is the canvas again where the core hands it to a page node:
 * the 3D scene draws with its own WebGL context, which can take a canvas but not another's texture.
 */
import type * as THREE from 'three'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'

/** Frames a canvas's texture is kept after a node last gave it. */
const KEEP = 300

const isCanvas = (v: unknown): v is HTMLCanvasElement => typeof HTMLCanvasElement !== 'undefined' && v instanceof HTMLCanvasElement

export class CanvasTextures {
  private readonly textures = new Map<HTMLCanvasElement, { texture: THREE.Texture; given: number }>()
  private readonly canvasOf = new WeakMap<object, HTMLCanvasElement>()
  private frameNo = 0

  /** A page node's outputs for the core: each canvas as its texture, drawn on again since. */
  toCore(outputs: Map<string, unknown>): Map<string, unknown> {
    return this.mapped(outputs, (v) => (isCanvas(v) ? this.textureOf(v) : v))
  }

  /** What the core gives a page node: each such texture as the canvas it is. */
  toPage(values: Map<string, unknown>): Map<string, unknown> {
    return this.mapped(values, (v) => (typeof v === 'object' && v !== null ? (this.canvasOf.get(v) ?? v) : v))
  }

  /** The map itself where nothing in it changes (most nodes'). */
  private mapped(values: Map<string, unknown>, to: (v: unknown) => unknown): Map<string, unknown> {
    let out = values
    for (const [key, value] of values) {
      const v = to(value)
      if (v === value) continue
      if (out === values) out = new Map(values)
      out.set(key, v)
    }
    return out
  }

  /** The canvas as a texture, uploaded again if it was drawn on since. */
  textureOf(canvas: HTMLCanvasElement): THREE.Texture {
    const renderer = getThreeShaderRenderer()
    let held = this.textures.get(canvas)
    if (held) {
      // One canvas may leave by two ports, or by two nodes: uploaded once a frame.
      if (held.given !== this.frameNo) renderer.updateTexture(held.texture, canvas)
    } else {
      held = { texture: renderer.createTexture(canvas), given: 0 }
      this.textures.set(canvas, held)
      this.canvasOf.set(held.texture, canvas)
    }
    held.given = this.frameNo
    return held.texture
  }

  frame(): void {
    this.frameNo++
    if (this.frameNo % KEEP === 0) this.free((given) => this.frameNo - given > KEEP)
  }

  /** Stop: the GPU's copies go (one still shown is uploaded again from its canvas). */
  stop(): void {
    this.free(() => true)
  }

  private free(done: (given: number) => boolean): void {
    for (const [canvas, { texture, given }] of this.textures) {
      if (!done(given)) continue
      texture.dispose()
      this.textures.delete(canvas)
    }
  }
}
