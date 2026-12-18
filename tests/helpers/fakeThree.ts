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
 * Anything else a node asks of the renderer (its GL context) throws, so a case that needs it shows
 * up as unrecorded rather than recorded wrong.
 */
import type * as THREE from 'three'
import type * as PostFxModule from '@/services/visual/postfx'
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

export class FakeThree {
  private draws = 0
  private targets = new WeakMap<object, string>()
  private nTargets = 0
  constructor(private readonly log: (call: NetCall) => void) {}

  /** A new case: draws and render targets numbered from 1 again. */
  reset(): void {
    this.draws = 0
    this.targets = new WeakMap()
    this.nTargets = 0
  }

  private targetName(t: THREE.WebGLRenderTarget): string {
    let n = this.targets.get(t)
    if (n === undefined) this.targets.set(t, (n = `rt-${++this.nTargets}`))
    return n
  }

  /** A new `THREE.WebGLRenderer(params)`, three.js itself (unfaked) given as `T`. */
  renderer(T: typeof THREE, params: { canvas?: HTMLCanvasElement } = {}): THREE.WebGLRenderer {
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
        ] as unknown as NetCall)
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
