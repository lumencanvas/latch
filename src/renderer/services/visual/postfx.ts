/**
 * Render 3D's tone mapping and post effects (Bloom, Depth of Field, Ambient Occlusion, Vignette).
 *
 * The composer runs inside ThreeRenderer's own WebGL context (LATCH has three separate contexts and
 * textures don't cross them), so the effects that need depth (DOF, AO) read it where it was drawn.
 * One composer per Render 3D node; it is rebuilt only when the scene, the camera or the set of
 * enabled effects changes, and settings are applied to the live passes each frame. Camera near/far
 * and projection aren't in the key: GTAO and Bokeh copy them from the camera on every render.
 */
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { VignetteShader } from 'three/examples/jsm/shaders/VignetteShader.js'

export type ToneMappingMode = 'none' | 'aces' | 'agx' | 'neutral'

export interface PostFxSettings {
  toneMapping: ToneMappingMode
  exposure: number
  bloom: boolean
  bloomStrength: number
  bloomRadius: number
  bloomThreshold: number
  dof: boolean
  focus: number
  aperture: number
  maxBlur: number
  ao: boolean
  aoRadius: number
  aoIntensity: number
  vignette: boolean
  vignetteAmount: number
}

export const TONE_MAPPINGS: Record<ToneMappingMode, THREE.ToneMapping> = {
  none: THREE.NoToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
}

/** Settings from Render 3D's controls; effects only count while the Effects section is on. */
export function readPostFx(get: (id: string) => unknown): PostFxSettings {
  const num = (id: string, d: number) => {
    const v = Number(get(id))
    return Number.isFinite(v) ? v : d
  }
  const on = get('effects') === true
  const mode = String(get('toneMapping') ?? 'none') as ToneMappingMode
  return {
    toneMapping: mode in TONE_MAPPINGS ? mode : 'none',
    exposure: Math.max(0, num('exposure', 1)),
    bloom: on && get('bloom') === true,
    bloomStrength: num('bloomStrength', 0.8),
    bloomRadius: num('bloomRadius', 0.4),
    bloomThreshold: num('bloomThreshold', 0.8),
    dof: on && get('dof') === true,
    focus: Math.max(0.01, num('focus', 5)),
    aperture: Math.max(0, num('aperture', 0.5)),
    maxBlur: Math.max(0, num('maxBlur', 0.01)),
    ao: on && get('ao') === true,
    aoRadius: Math.max(0.01, num('aoRadius', 0.5)),
    aoIntensity: Math.min(1, Math.max(0, num('aoIntensity', 1))),
    vignette: on && get('vignette') === true,
    vignetteAmount: Math.max(0, num('vignetteAmount', 1)),
  }
}

/** Does this need the composer (any effect on)? Tone mapping alone is done by the renderer itself. */
export function hasEffects(s: PostFxSettings): boolean {
  return s.bloom || s.dof || s.ao || s.vignette
}

/** The passes, in order, for these settings (exported for tests). */
export function passPlan(s: PostFxSettings): string[] {
  const plan = ['render']
  if (s.ao) plan.push('ao')
  if (s.dof) plan.push('dof')
  if (s.bloom) plan.push('bloom')
  plan.push('output')
  if (s.vignette) plan.push('vignette')
  return plan
}

/** Set the renderer's tone mapping for one render and put it back after (the renderer is shared). */
export function withToneMapping(renderer: THREE.WebGLRenderer, s: PostFxSettings, draw: () => void): void {
  const prevMode = renderer.toneMapping
  const prevExposure = renderer.toneMappingExposure
  renderer.toneMapping = TONE_MAPPINGS[s.toneMapping]
  renderer.toneMappingExposure = s.exposure
  try {
    draw()
  } finally {
    renderer.toneMapping = prevMode
    renderer.toneMappingExposure = prevExposure
  }
}

interface Built {
  key: string
  composer: EffectComposer
  bloom?: UnrealBloomPass
  dof?: BokehPass
  ao?: GTAOPass
  vignette?: ShaderPass
}

/** One node's composer. */
export class PostFx {
  private built: Built | null = null

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** Draw `scene` through the effects to the renderer's canvas (already sized to width × height). */
  render(scene: THREE.Scene, camera: THREE.Camera, width: number, height: number, s: PostFxSettings): void {
    const key = `${scene.uuid}|${camera.uuid}|${passPlan(s).join(',')}`
    if (this.built?.key !== key) {
      this.dispose()
      this.built = this.build(key, scene, camera, width, height, s)
    }
    const b = this.built
    const size = b.composer.renderTarget1
    if (size.width !== width || size.height !== height) b.composer.setSize(width, height)
    if (b.bloom) {
      b.bloom.strength = s.bloomStrength
      b.bloom.radius = s.bloomRadius
      b.bloom.threshold = s.bloomThreshold
    }
    if (b.dof) {
      const u = b.dof.uniforms as Record<string, THREE.IUniform>
      u.focus.value = s.focus
      u.aperture.value = s.aperture / 1000 // BokehPass wants tiny apertures; the control reads 0..10
      u.maxblur.value = s.maxBlur
      u.aspect.value = width / height
    }
    if (b.ao) {
      b.ao.blendIntensity = s.aoIntensity
      b.ao.updateGtaoMaterial({ radius: s.aoRadius })
    }
    if (b.vignette) b.vignette.uniforms.darkness.value = s.vignetteAmount
    withToneMapping(this.renderer, s, () => b.composer.render())
  }

  private build(key: string, scene: THREE.Scene, camera: THREE.Camera, width: number, height: number, s: PostFxSettings): Built {
    const composer = new EffectComposer(this.renderer)
    composer.setPixelRatio(1)
    composer.setSize(width, height)
    const built: Built = { key, composer }
    composer.addPass(new RenderPass(scene, camera))
    if (s.ao) {
      built.ao = new GTAOPass(scene, camera, width, height)
      composer.addPass(built.ao)
    }
    if (s.dof) {
      built.dof = new BokehPass(scene, camera, { focus: s.focus, aperture: s.aperture / 1000, maxblur: s.maxBlur })
      // BokehPass leaves this at 1 whatever the camera, which focuses an orthographic one far too near.
      built.dof.materialBokeh.defines.PERSPECTIVE_CAMERA = camera instanceof THREE.PerspectiveCamera ? 1 : 0
      composer.addPass(built.dof)
    }
    if (s.bloom) {
      built.bloom = new UnrealBloomPass(new THREE.Vector2(width, height), s.bloomStrength, s.bloomRadius, s.bloomThreshold)
      composer.addPass(built.bloom)
    }
    // Tone mapping and sRGB happen here, after the effects that want linear light.
    composer.addPass(new OutputPass())
    // Vignette mixes toward black, which only darkens in display range: in HDR light a pixel at 3.0
    // stays above 1 at the corners. So it runs after tone mapping.
    if (s.vignette) {
      built.vignette = new ShaderPass(VignetteShader)
      built.vignette.uniforms.offset.value = 1
      composer.addPass(built.vignette)
    }
    return built
  }

  dispose(): void {
    const b = this.built
    if (!b) return
    this.built = null
    for (const pass of b.composer.passes) pass.dispose()
    b.composer.dispose()
  }
}
