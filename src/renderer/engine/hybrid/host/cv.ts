/**
 * OpenCV for the Rust nodes: the app's worker (services/visual/OpenCVService.ts), with each node's
 * picture held in a canvas and a texture as the TypeScript nodes hold theirs.
 */
import type * as THREE from 'three'
import { sourceToImageData } from '@/services/visual/cvSource'
import { openCVService, type OpenCVExtra } from '@/services/visual/OpenCVService'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { Tickets } from './tickets'

interface Held {
  canvas: HTMLCanvasElement
  texture: THREE.Texture | null
}
type Answer = { texture: THREE.Texture | null; width: number; height: number; extra: OpenCVExtra } | { failed: string }

export class CvHost {
  private readonly answers = new Tickets<Answer>()
  private readonly held = new Map<string, Held>()

  /** `ready`, `loading`, `unloaded`, or `{ failed }` with why the load did. */
  status(): string | { failed: string } {
    if (openCVService.isReady()) return 'ready'
    const failed = openCVService.getLoadError()
    if (failed) return { failed }
    return openCVService.isLoading() ? 'loading' : 'unloaded'
  }

  load(): void {
    // The service keeps why it failed.
    openCVService.load().catch(() => {})
  }

  process(node: string, op: string, params: Record<string, unknown>, source: unknown): number {
    return this.answers.start(this.run(node, op, params, source))
  }

  private async run(node: string, op: string, params: Record<string, unknown>, source: unknown): Promise<Answer> {
    let held = this.held.get(node)
    if (!held) this.held.set(node, (held = { canvas: document.createElement('canvas'), texture: null }))
    try {
      const pixels = sourceToImageData(source)
      if (!pixels) throw new Error('the picture has gone')
      const { imageData, extra } = await openCVService.process(node, op, params, pixels)
      // Stopped or deleted while the worker ran: a texture made now would never be freed.
      if (imageData && this.held.get(node) === held) this.show(held, imageData)
      return { texture: held.texture, width: held.canvas.width, height: held.canvas.height, extra }
    } catch (e) {
      console.error('[OpenCV] op failed:', e)
      return { failed: e instanceof Error ? e.message : String(e) }
    }
  }

  private show(held: Held, picture: ImageData): void {
    held.canvas.width = picture.width
    held.canvas.height = picture.height
    held.canvas.getContext('2d')?.putImageData(picture, 0, 0)
    const renderer = getThreeShaderRenderer()
    if (held.texture) renderer.updateTexture(held.texture, held.canvas)
    else held.texture = renderer.createTexture(held.canvas)
  }

  take(ticket: number): Answer | undefined {
    return this.answers.take(ticket)
  }

  /** The node's picture freed, and what the worker kept for it (optical flow's last frame). */
  dispose(node: string): void {
    const held = this.held.get(node)
    if (held) {
      this.held.delete(node)
      held.texture?.dispose()
      held.canvas.width = held.canvas.height = 0
    }
    openCVService.dispose(node)
  }

  disposeAll(): void {
    for (const node of [...this.held.keys()]) this.dispose(node)
    openCVService.disposeAll()
  }
}
