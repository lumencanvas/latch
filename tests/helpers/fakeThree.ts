/**
 * three.js's `WebGLRenderer` for the recorders (docs/agents/plans/N9_3D_2026-12-18.md, step 3):
 * the app's `ThreeRenderer` runs as it is, on real three.js scenes, cameras and render targets,
 * and only the GPU is faked, which is the part three.c is natively. Each draw is logged:
 *
 *   ['threeRender', texture, { target, size, toneMapping, exposure, shadows, scene, camera }]
 *
 * `texture` names what the draw made (`texture#three-<n>`, n from 1 per case); `target` names the
 * render target drawn into (`rt-<n>`, numbered on first draw in the case, with its size and
 * whether it has a depth texture), or is `null` for the canvas; `scene` and `camera` are described as
 * `threeDescribe.ts` describes them, numbered within the draw. A draw into the canvas leaves the
 * canvas holding its texture (`fakeCanvas.ts`'s `holdTexture`), so Render 3D's copy of it logs
 * `['drawImage', texture, …]`. A render target's texture (`properties.get(texture).__webglTexture`)
 * is the name of the last draw into it.
 *
 * Render 3D's post effects (`PostFx`, services/visual/postfx.ts) are faked too ([`fakePostFx`]):
 * their draw is logged as one, with `effects` added, `{ plan, size, ao?, dof?, bloom?, vignette? }`:
 * the composer's passes in order, its size as given, and each pass's settings as `PostFx` sets
 * them (`dof: [focus, aperture / 1000, maxBlur, width / height]`, `bloom: [strength, radius,
 * threshold]`, `ao: [radius, intensity]`, `vignette: darkness`), the pixels being the host's.
 *
 * Render 3D's depth picture (`DepthPicture`, services/visual/depthPicture.ts) is the last draw's, so
 * it is logged as what it adds to it ([`fakeDepthPicture`]): `['threeDepth', texture, { size, range }]`,
 * `texture` being `texture#three-<n>-depth` of draw n.
 *
 * Environment 3D's light (`PMREMGenerator`, [`FakeThree.pmrem`]) is three's own generator, its
 * target made as three makes it (the scene describes it), with its passes (a cube render, a blur,
 * the prefilter: the host's) one logged call:
 *
 *   ['threeEnv', n, { from, size, sigma?, near?, far? }]   then, when the target is let go of,
 *   ['threeEnvFree', n]
 *
 * `from` is `{ room: true }` (three's RoomEnvironment), `{ sky: { uniforms, scale } }` (a scene
 * holding three's Sky: its uniforms' values, a vector as an array) or `{ equirect: m }` (HDR load
 * m's texture). An HDRI (`HDRLoader.loadAsync(url)`, [`FakeThree.hdrLoad`]) is the host's load:
 * `['hdrLoad', url, m]`, settled by the story (`{ hdrLoaded: [m, width, height] }` or
 * `{ hdrFailed: [m, message] }`), and `['hdrFree', m]` when its texture is disposed.
 *
 * Anything else a node asks of the renderer (its GL context) throws, so a case that needs it shows
 * up as unrecorded rather than recorded wrong.
 */
import type * as THREE from 'three'
import type * as DepthPictureModule from '@/services/visual/depthPicture'
import type * as PostFxModule from '@/services/visual/postfx'
import type { ThreeRenderer } from '@/services/visual/ThreeRenderer'
import type { NetCall } from './vectorFormat'
import { holdTexture } from './fakeCanvas'
import { ThreeIds, describeThree } from './threeDescribe'
import { encodeValue } from './vectorRecorder'

const HANDLE = Symbol.for('latch.handle')

/** A texture made by a draw: a handle the recorder writes as `{ $handle: 'texture#three-<n>' }`. */
function named(name: string, width: number, height: number): object {
  const t = { image: { width, height } }
  Object.defineProperty(t, HANDLE, { value: `texture#${name}` })
  return t
}

const unrecorded = (what: string) => () => {
  throw new Error(`fakeThree: ${what} isn't recorded`)
}

/** Three's PMREMGenerator, with the parts the fake reaches into. */
type Pmrem = THREE.PMREMGenerator & { _setSize(size: number): void; _allocateTarget(): THREE.WebGLCubeRenderTarget; _cubeSize: number }

/** What a PMREM is made from: three's RoomEnvironment, or a scene holding three's Sky. */
function envSource(scene: THREE.Scene): unknown {
  if (scene.name === 'RoomEnvironment') return { room: true }
  const sky = scene.children[0] as (THREE.Mesh & { isSky?: boolean; material: THREE.ShaderMaterial }) | undefined
  if (scene.children.length === 1 && sky?.isSky) {
    const uniforms: Record<string, unknown> = {}
    for (const [k, u] of Object.entries(sky.material.uniforms)) {
      const v = u.value as unknown
      uniforms[k] = v instanceof Object && (v as THREE.Vector3).isVector3 ? (v as THREE.Vector3).toArray() : v
    }
    return { sky: { uniforms, scale: sky.scale.toArray() } }
  }
  throw new Error("fakeThree: a PMREM of this scene isn't recorded")
}

export class FakeThree {
  private draws = 0
  private targets = new WeakMap<object, string>()
  private nTargets = 0
  private envs = 0
  private hdrs: Array<{ resolve: (t: THREE.DataTexture) => void; reject: (e: unknown) => void }> = []
  /** Each loaded HDRI's load number. */
  private hdrOf = new WeakMap<object, number>()
  /** three.js itself, as the mocks hand it over. */
  private T: typeof THREE | null = null
  constructor(private readonly log: (call: NetCall) => void) {}

  /** A new case: draws, render targets, PMREMs and HDR loads numbered from 1 (0) again. */
  reset(): void {
    this.draws = 0
    this.targets = new WeakMap()
    this.nTargets = 0
    this.envs = 0
    this.hdrs = []
  }

  /**
   * A new `THREE.PMREMGenerator(renderer)`: three's, whose `fromScene` and `fromEquirectangular`
   * make their target as three does (`_setSize`, `_allocateTarget`) and log the rest as one call.
   */
  pmrem(T: typeof THREE, renderer: THREE.WebGLRenderer): THREE.PMREMGenerator {
    this.T = T
    const g = new T.PMREMGenerator(renderer) as Pmrem
    const made = (from: unknown, rest: Record<string, unknown>) => {
      const target = g._allocateTarget()
      const n = ++this.envs
      this.log(['threeEnv', n, { from, size: g._cubeSize, ...rest }])
      const dispose = target.dispose.bind(target)
      target.dispose = () => {
        this.log(['threeEnvFree', n])
        dispose()
      }
      return target
    }
    g.fromScene = (scene: THREE.Scene, sigma = 0, near = 0.1, far = 100, options: { size?: number; position?: unknown } = {}) => {
      if (options.position !== undefined) throw new Error("fakeThree: a PMREM's position isn't recorded")
      g._setSize(options.size ?? 256)
      return made(envSource(scene), { sigma, near, far })
    }
    g.fromEquirectangular = (texture: THREE.Texture, renderTarget: THREE.WebGLRenderTarget | null = null) => {
      const m = this.hdrOf.get(texture)
      if (renderTarget || m === undefined) throw new Error("fakeThree: a PMREM of this texture isn't recorded")
      g._setSize((texture.image as { width: number }).width / 4)
      return made({ equirect: m }, {})
    }
    g.fromCubemap = unrecorded('a PMREM of a cubemap')
    return g
  }

  /** `new HDRLoader().loadAsync(url)`: logged, and settled by the story ([`FakeThree.hdrSettle`]). */
  hdrLoad(url: string): Promise<THREE.DataTexture> {
    const m = this.hdrs.length
    this.log(['hdrLoad', url, m])
    return new Promise((resolve, reject) => this.hdrs.push({ resolve, reject }))
  }

  /**
   * A story's answer to HDR load `m`: its texture (sized; its pixels are the host's), made as
   * HDRLoader leaves one (half floats, linear, no mipmaps, flipped), or its error.
   */
  hdrSettle(m: number, answer: { width: number; height: number } | { error: string }): void {
    const load = this.hdrs[m]
    if (!load) throw new Error(`story: no HDR load ${m}`)
    if ('error' in answer) return load.reject(new Error(answer.error))
    const T = this.T
    if (!T) throw new Error('story: an HDRI landed before three.js was met')
    const t = new T.DataTexture(null, answer.width, answer.height, T.RGBAFormat, T.HalfFloatType)
    Object.assign(t, { colorSpace: T.LinearSRGBColorSpace, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false, flipY: true })
    t.needsUpdate = true
    this.hdrOf.set(t, m)
    t.addEventListener('dispose', () => this.log(['hdrFree', m]))
    load.resolve(t)
  }

  private targetName(t: THREE.WebGLRenderTarget): string {
    let n = this.targets.get(t)
    if (n === undefined) this.targets.set(t, (n = `rt-${++this.nTargets}`))
    return n
  }

  /** A new `THREE.WebGLRenderer(params)`, three.js itself (unfaked) given as `T`. */
  renderer(T: typeof THREE, params: { canvas?: HTMLCanvasElement } = {}): THREE.WebGLRenderer {
    this.T = T
    const canvas = params.canvas ?? document.createElement('canvas')
    let target: THREE.WebGLRenderTarget | null = null
    let ratio = 1
    /** Each render target texture's last draw (what `properties.get` answers). */
    const made = new WeakMap<object, object>()
    /** The post effects the next draw goes through ([`fakePostFx`]). */
    let effects: unknown
    const r = {
      domElement: canvas,
      shadowMap: { enabled: false, type: T.PCFShadowMap, autoUpdate: true, needsUpdate: false },
      outputColorSpace: T.SRGBColorSpace as string,
      toneMapping: T.NoToneMapping as number,
      toneMappingExposure: 1,
      autoClear: true,
      setSize(w: number, h: number) {
        canvas.width = Math.floor(w * ratio)
        canvas.height = Math.floor(h * ratio)
      },
      setPixelRatio(p: number) {
        ratio = p
      },
      getPixelRatio: () => ratio,
      setRenderTarget(t: THREE.WebGLRenderTarget | null) {
        target = t
      },
      getRenderTarget: () => target,
      render: (scene: THREE.Scene, camera: THREE.Camera) => {
        // three's own first steps of a draw: the scene's world matrices, then a lone camera's.
        // An avatar's next update reads what this leaves cached (three-vrm reads matrixWorld).
        if (scene.matrixWorldAutoUpdate === true) scene.updateMatrixWorld()
        if (camera.parent === null && camera.matrixWorldAutoUpdate === true) camera.updateMatrixWorld()
        const ids = new ThreeIds()
        const enc = (x: unknown) => encodeValue(x)
        const size = target ? [target.width, target.height] : [canvas.width, canvas.height]
        const texture = named(`three-${++this.draws}`, size[0], size[1])
        this.log([
          'threeRender',
          texture,
          {
            target: target ? [this.targetName(target), target.width, target.height, !!target.depthTexture] : null,
            size,
            toneMapping: r.toneMapping,
            exposure: enc(r.toneMappingExposure),
            shadows: [r.shadowMap.enabled, r.shadowMap.type],
            colorSpace: r.outputColorSpace,
            scene: describeThree(scene, ids, enc),
            camera: describeThree(camera, ids, enc),
            ...(effects !== undefined ? { effects } : {}),
          },
        ])
        if (target) {
          made.set(target.texture, texture)
          if (target.depthTexture) made.set(target.depthTexture, named(`three-${this.draws}-depth`, size[0], size[1]))
        } else holdTexture(canvas, texture)
      },
      properties: {
        get: (t: object) => ({ __webglTexture: made.get(t) }),
      },
      getContext: unrecorded('the GL context'),
      dispose() {},
      /** The last draw's depth as a picture ([`fakeDepthPicture`]). */
      renderDepth: (range: number) => {
        const size: [number, number] = [canvas.width, canvas.height]
        const texture = named(`three-${this.draws}-depth`, ...size)
        this.log(['threeDepth', texture, { size, range }])
        return texture
      },
      /** A draw through post effects ([`fakePostFx`]). */
      renderEffects(scene: THREE.Scene, camera: THREE.Camera, fx: unknown) {
        effects = fx
        try {
          r.render(scene, camera)
        } finally {
          effects = undefined
        }
      },
    }
    return r as unknown as THREE.WebGLRenderer
  }
}

/**
 * `PostFx` for the recorders, given the real module: its draw is the fake renderer's, logged with
 * the effects as the composer would draw them (see the top of this file).
 */
export function fakePostFx(fx: typeof PostFxModule): typeof PostFxModule.PostFx {
  class PostFx {
    constructor(private readonly renderer: THREE.WebGLRenderer) {}

    render(scene: THREE.Scene, camera: THREE.Camera, width: number, height: number, s: PostFxModule.PostFxSettings): void {
      const effects = {
        plan: fx.passPlan(s),
        size: [width, height],
        ...(s.ao ? { ao: [s.aoRadius, s.aoIntensity] } : {}),
        ...(s.dof ? { dof: [s.focus, s.aperture / 1000, s.maxBlur, width / height] } : {}),
        ...(s.bloom ? { bloom: [s.bloomStrength, s.bloomRadius, s.bloomThreshold] } : {}),
        ...(s.vignette ? { vignette: s.vignetteAmount } : {}),
      }
      const r = this.renderer as unknown as { renderEffects(scene: THREE.Scene, camera: THREE.Camera, fx: unknown): void }
      fx.withToneMapping(this.renderer, s, () => r.renderEffects(scene, camera, effects))
    }

    dispose(): void {}
  }
  return PostFx as unknown as typeof PostFxModule.PostFx
}

/** `DepthPicture` for the recorders: the fake renderer's last draw's depth. */
export function fakeDepthPicture(): typeof DepthPictureModule.DepthPicture {
  class DepthPicture {
    private readonly canvas = document.createElement('canvas')
    constructor(private readonly three: ThreeRenderer) {}

    draw(_scene: THREE.Scene, _camera: THREE.Camera, _width: number, _height: number, range: number): HTMLCanvasElement {
      const r = this.three.getRenderer() as unknown as { renderDepth(range: number): object }
      const { width, height } = this.three.getCanvas()
      Object.assign(this.canvas, { width, height })
      holdTexture(this.canvas, r.renderDepth(range))
      return this.canvas
    }

    dispose(): void {}
  }
  return DepthPicture as unknown as typeof DepthPictureModule.DepthPicture
}
