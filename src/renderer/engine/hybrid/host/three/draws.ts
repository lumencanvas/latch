/** The core's 3D draws, on the app's one 3D renderer: Render 3D's, and Environment 3D's light. */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { Sky } from 'three/examples/jsm/objects/Sky.js'
import { DepthPicture } from '@/services/visual/depthPicture'
import { PostFx, TONE_MAPPINGS, withToneMapping, type PostFxSettings } from '@/services/visual/postfx'
import { getThreeRenderer } from '@/services/visual/ThreeRenderer'
import { messageOf } from '../messages'

interface Effects {
  ao?: [number, number]
  dof?: [number, number, number]
  bloom?: [number, number, number]
  vignette?: number
}

export interface Draw {
  width: number
  height: number
  /** The distance its depth picture reads black at, when it wants one. */
  depth?: number
  toneMapping: number
  exposure: number
  effects?: Effects
}

interface Held {
  canvas: HTMLCanvasElement
  fx?: PostFx
  depth?: DepthPicture
}

export interface Drawn {
  texture: HTMLCanvasElement
  depth?: HTMLCanvasElement
}

/** The effects as `PostFx` takes them. */
function settings({ toneMapping, exposure, effects = {} }: Draw): PostFxSettings {
  const { ao, dof, bloom, vignette } = effects
  const mode = (Object.keys(TONE_MAPPINGS) as (keyof typeof TONE_MAPPINGS)[]).find((k) => TONE_MAPPINGS[k] === toneMapping) ?? 'none'
  return {
    toneMapping: mode,
    exposure,
    ao: !!ao,
    aoRadius: ao?.[0] ?? 0,
    aoIntensity: ao?.[1] ?? 0,
    dof: !!dof,
    focus: dof?.[0] ?? 0,
    aperture: dof?.[1] ?? 0,
    maxBlur: dof?.[2] ?? 0,
    bloom: !!bloom,
    bloomStrength: bloom?.[0] ?? 0,
    bloomRadius: bloom?.[1] ?? 0,
    bloomThreshold: bloom?.[2] ?? 0,
    vignette: vignette !== undefined,
    vignetteAmount: vignette ?? 0,
  }
}

export class Draws {
  private readonly held = new Map<string, Held>()

  draw(owner: string, scene: THREE.Scene, camera: THREE.Camera, d: Draw): Drawn {
    const renderer = getThreeRenderer()
    const { width, height } = d
    const node: Held = this.held.get(owner) ?? { canvas: document.createElement('canvas') }
    this.held.set(owner, node)
    const fx = settings(d)
    if (d.effects) {
      const post = (node.fx ??= new PostFx(renderer.getRenderer()))
      renderer.renderToCanvas(scene, camera, width, height, () => post.render(scene, camera, width, height, fx))
    } else {
      node.fx?.dispose()
      node.fx = undefined
      renderer.renderToCanvas(scene, camera, width, height, (r) => withToneMapping(r, fx, () => r.render(scene, camera)))
    }
    // The renderer has one canvas: each node's draw is copied into its own, or the next would be it.
    const drawn = renderer.getCanvas()
    const { canvas } = node
    if (canvas.width !== drawn.width) canvas.width = drawn.width
    if (canvas.height !== drawn.height) canvas.height = drawn.height
    const g = canvas.getContext('2d')
    g?.clearRect(0, 0, canvas.width, canvas.height)
    g?.drawImage(drawn, 0, 0)
    const texture = g ? canvas : drawn
    if (d.depth === undefined) {
      node.depth?.dispose()
      node.depth = undefined
      return { texture }
    }
    const picture = (node.depth ??= new DepthPicture(renderer))
    return { texture, depth: picture.draw(scene, camera, width, height, d.depth) }
  }

  free(owner: string): void {
    const node = this.held.get(owner)
    node?.fx?.dispose()
    node?.depth?.dispose()
    this.held.delete(owner)
    getThreeRenderer().disposeNode(owner)
  }
}

export type EnvironmentFrom = { room: true } | { sky: { uniforms: Record<string, unknown>; scale: [number, number, number] } } | { equirect: number }

/** The light Environment 3D makes of a room, a sky or a picture. */
export class Environments {
  private pmrem: THREE.PMREMGenerator | null = null
  private sky: { mesh: Sky; scene: THREE.Scene } | null = null
  private readonly targets = new Map<number, THREE.WebGLRenderTarget>()
  private made = 0
  /** Loaded pictures by load: null while it's on its way, why it failed. */
  private readonly pictures = new Map<number, THREE.DataTexture | string | null>()
  private loads = 0

  make(from: EnvironmentFrom, planes: [number, number, number] | undefined): number {
    const generator = this.generator()
    const [sigma, near, far] = planes ?? []
    let target: THREE.WebGLRenderTarget
    if ('room' in from) {
      const room = new RoomEnvironment()
      target = generator.fromScene(room, sigma, near, far)
      room.dispose()
    } else if ('sky' in from) {
      target = generator.fromScene(this.skyScene(from.sky), sigma, near, far)
    } else target = generator.fromEquirectangular(this.pictures.get(from.equirect) as THREE.DataTexture)
    this.targets.set(++this.made, target)
    return this.made
  }

  texture(n: number): THREE.Texture {
    return this.targets.get(n)?.texture ?? new THREE.Texture()
  }

  free(n: number): void {
    this.targets.get(n)?.dispose()
    this.targets.delete(n)
  }

  private generator(): THREE.PMREMGenerator {
    return (this.pmrem ??= new THREE.PMREMGenerator(getThreeRenderer().getRenderer()))
  }

  private skyScene({ uniforms, scale }: { uniforms: Record<string, unknown>; scale: [number, number, number] }): THREE.Scene {
    if (!this.sky) {
      this.sky = { mesh: new Sky(), scene: new THREE.Scene() }
      this.sky.scene.add(this.sky.mesh)
    }
    const { mesh, scene } = this.sky
    mesh.scale.set(...scale)
    for (const [name, v] of Object.entries(uniforms)) {
      const u = (mesh.material.uniforms as Record<string, THREE.IUniform | undefined>)[name]
      if (!u) continue
      if (Array.isArray(v)) (u.value as THREE.Vector3).fromArray(v as number[])
      else u.value = v
    }
    return scene
  }

  load(url: string): number {
    // Ready for it to land.
    this.generator()
    const n = this.loads++
    this.pictures.set(n, null)
    new HDRLoader().loadAsync(url).then(
      (texture) => {
        texture.mapping = THREE.EquirectangularReflectionMapping
        if (this.pictures.has(n)) this.pictures.set(n, texture)
        else texture.dispose()
      },
      (e: unknown) => {
        if (this.pictures.has(n)) this.pictures.set(n, messageOf(e))
      },
    )
    return n
  }

  /** Its width and height, or why it failed; nothing while it's on its way. */
  loaded(n: number): [number, number] | string | undefined {
    const p = this.pictures.get(n)
    if (typeof p === 'string') return p
    const image = p?.image as { width: number; height: number } | undefined
    return image && [image.width, image.height]
  }

  /** A picture let go of, or a load whose node left before it landed. */
  freePicture(n: number): void {
    const p = this.pictures.get(n)
    if (p instanceof THREE.Texture) p.dispose()
    this.pictures.delete(n)
  }
}
