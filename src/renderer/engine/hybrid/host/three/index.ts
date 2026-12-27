/** three.js for the core's 3D nodes: its scenes' objects (`objects.ts`) and its draws (`draws.ts`). */
import type * as THREE from 'three'
import { dropXRView, latestXRInput, setXRView, xrPresenting, xrStatus, type XRInputState } from '@/services/visual/xrSession'
import type { CanvasTextures } from '../canvases'
import { Avatars } from './avatars'
import { Draws, Environments, type Draw, type Drawn } from './draws'
import { SceneFiles } from './files'
import { ThreeObjects } from './objects'

export class ThreeHost {
  readonly environments = new Environments()
  readonly objects = new ThreeObjects((n) => this.environments.texture(n))
  readonly avatars = new Avatars(this.objects)
  readonly files = new SceneFiles((object, free) => this.objects.own(object, free), this.avatars)
  private readonly draws = new Draws()
  /** What each Render 3D drew last, to its canvas and to its target: what it shows while a headset has the renderer. */
  private readonly last = new Map<string, { canvas?: Drawn; target?: Drawn }>()

  constructor(private readonly canvases: CanvasTextures) {}

  render(owner: string, scene: number, camera: number, draw: Draw): { texture: unknown; depth?: unknown } | null {
    const s = this.objects.find(scene) as THREE.Scene
    const c = this.objects.find(camera) as THREE.Camera
    setXRView(owner, s, c)
    // The session draws the scene from its own loop, and the shared renderer is its meanwhile.
    const last = this.last.get(owner) ?? {}
    this.last.set(owner, last)
    const into = draw.depth ? 'target' : 'canvas'
    if (!xrPresenting()) last[into] = this.draws.draw(owner, s, c, draw)
    const drawn = last[into]
    if (!drawn) return null
    const { texture, depth } = drawn
    return { texture: texture instanceof HTMLCanvasElement ? this.canvases.textureOf(texture) : texture, depth }
  }

  /** What the node says of a headset. */
  xr(owner: string): string {
    return xrStatus(owner)
  }

  /** The head, hands and controllers, for XR Input. */
  xrInput(): XRInputState {
    return latestXRInput()
  }

  /** A Render 3D with nothing to draw, or gone. */
  renderEnd(owner: string): void {
    if (!this.last.delete(owner)) return
    dropXRView(owner)
    this.draws.free(owner)
  }

  /** Stop: a node lets go of its own draws; what is left was never told. */
  stop(): void {
    for (const owner of [...this.last.keys()]) this.renderEnd(owner)
  }
}
