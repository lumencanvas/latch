/**
 * Environment 3D: image-based light (and optionally the background) for a scene, made with three's
 * PMREM in ThreeRenderer's own context. Sources need no files except an HDRI the user picks:
 *  - room: three's RoomEnvironment (a soft-boxed studio),
 *  - sky:  three's physical Sky (sun position, haze, clouds), with an optional shadow-casting sun,
 *  - hdri: an equirectangular .hdr from a URL (Open File's URL, or one typed in).
 *
 * Scene 3D owns the scene and sets its background colour and fallback lights every frame, so this
 * talks to it through two flags on `scene.userData` (see ENV_BACKGROUND / ENV_LIGHT): while they are
 * set, Scene 3D leaves the background alone and hides its fallback lights.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { Sky } from 'three/examples/jsm/objects/Sky.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'

/** scene.userData flag: an Environment node drives the background; Scene 3D must not set its colour. */
export const ENV_BACKGROUND = 'latchEnvBackground'
/** scene.userData flag: an Environment node lights the scene; Scene 3D hides its fallback lights. */
export const ENV_LIGHT = 'latchEnvLight'

export type EnvSource = 'room' | 'sky' | 'hdri'

export interface EnvSettings {
  source: EnvSource
  intensity: number
  background: boolean
  blur: number
  backgroundIntensity: number
  onlyLight: boolean
  sunElevation: number
  sunAzimuth: number
  haze: number
  clouds: number
  sunLight: boolean
  sunIntensity: number
  hdriUrl: string
}

export function readEnv(get: (id: string) => unknown, urlInput?: unknown): EnvSettings {
  const num = (id: string, d: number, lo = -Infinity, hi = Infinity) => {
    const v = Number(get(id))
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d
  }
  const src = String(get('source') ?? 'room')
  const typed = typeof get('hdriUrl') === 'string' ? (get('hdriUrl') as string).trim() : ''
  return {
    source: src === 'sky' || src === 'hdri' ? src : 'room',
    intensity: num('intensity', 1, 0, 10),
    background: get('background') !== false,
    blur: num('blur', 0, 0, 1),
    backgroundIntensity: num('backgroundIntensity', 1, 0, 10),
    onlyLight: get('onlyLight') !== false,
    sunElevation: num('sunElevation', 20, -10, 90),
    sunAzimuth: num('sunAzimuth', 180, -360, 360),
    haze: num('haze', 2, 0, 20),
    clouds: num('clouds', 0.4, 0, 1),
    sunLight: get('sunLight') !== false,
    sunIntensity: num('sunIntensity', 2, 0, 20),
    hdriUrl: typeof urlInput === 'string' && urlInput ? urlInput : typed,
  }
}

/** Unit vector toward the sun. */
export function sunDirection(elevationDeg: number, azimuthDeg: number): THREE.Vector3 {
  const phi = THREE.MathUtils.degToRad(90 - elevationDeg)
  const theta = THREE.MathUtils.degToRad(azimuthDeg)
  return new THREE.Vector3().setFromSphericalCoords(1, phi, theta)
}

/** What a rebuild depends on (sky values rounded so tiny drifts don't rebuild every frame). */
export function envKey(s: EnvSettings): string {
  if (s.source === 'room') return 'room'
  if (s.source === 'hdri') return `hdri|${s.hdriUrl}`
  const r = (v: number, step: number) => Math.round(v / step) * step
  return `sky|${r(s.sunElevation, 0.25)}|${r(s.sunAzimuth, 0.5)}|${r(s.haze, 0.05)}|${r(s.clouds, 0.01)}`
}

/** Three's physical sky is far brighter than a screen (its demo renders at half exposure): this brings
 *  Intensity 1 to a natural daylight level next to the studio and HDRIs. */
export const SKY_GAIN = 0.4

/** A sky rebuild costs a cube render and blur: at most this often while the sun moves. */
const SKY_REBUILD_MS = 100

export type EnvStatus = 'ready' | 'loading' | 'needs a file' | 'failed'

export class EnvironmentState {
  private pmrem: THREE.PMREMGenerator | null = null
  private envTarget: THREE.WebGLRenderTarget | null = null
  private builtKey = ''
  private lastBuild = 0
  private sky: Sky | null = null
  private skyScene: THREE.Scene | null = null
  private sun: THREE.DirectionalLight | null = null
  private scene: THREE.Scene | null = null
  private loadToken = 0
  private hdri: { url: string; texture: THREE.DataTexture | null; error: string } | null = null
  status: EnvStatus = 'loading'
  error = ''

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** Apply to `scene` (rebuilding the light when its inputs changed); call once per frame. */
  apply(scene: THREE.Scene, s: EnvSettings, now: number): void {
    if (this.scene && this.scene !== scene) this.detach()
    this.scene = scene

    const key = envKey(s)
    if (key !== this.builtKey) {
      const throttled = s.source === 'sky' && this.builtKey.startsWith('sky|') && now - this.lastBuild < SKY_REBUILD_MS
      if (!throttled) this.rebuild(key, s, now)
    }

    const tex = this.envTarget?.texture ?? null
    scene.environment = tex
    const gain = s.source === 'sky' ? SKY_GAIN : 1
    scene.environmentIntensity = s.intensity * gain
    const showBg = s.background && !!tex
    if (showBg) {
      scene.background = tex
      scene.backgroundBlurriness = s.blur
      scene.backgroundIntensity = s.backgroundIntensity * gain
    } else if (scene.background === tex || scene.background instanceof THREE.Texture) {
      scene.background = null // Scene 3D puts its colour back next frame
    }
    scene.userData[ENV_BACKGROUND] = showBg
    scene.userData[ENV_LIGHT] = s.onlyLight && !!tex

    this.applySun(scene, s)
  }

  private applySun(scene: THREE.Scene, s: EnvSettings): void {
    const want = s.source === 'sky' && s.sunLight && s.sunElevation > -2
    if (!want) {
      if (this.sun?.parent) this.sun.parent.remove(this.sun)
      return
    }
    if (!this.sun) {
      this.sun = new THREE.DirectionalLight(0xffffff, s.sunIntensity)
      this.sun.castShadow = true
      this.sun.shadow.mapSize.set(2048, 2048)
      const cam = this.sun.shadow.camera
      cam.left = cam.bottom = -12
      cam.right = cam.top = 12
      cam.near = 0.5
      cam.far = 60
      this.sun.shadow.bias = -0.0005
    }
    if (this.sun.parent !== scene) scene.add(this.sun)
    if (this.sun.target.parent !== scene) scene.add(this.sun.target)
    this.sun.position.copy(sunDirection(s.sunElevation, s.sunAzimuth)).multiplyScalar(25)
    // A low sun is warmer and weaker.
    const k = THREE.MathUtils.clamp(s.sunElevation / 30, 0, 1)
    this.sun.color.setRGB(1, 0.75 + 0.25 * k, 0.55 + 0.45 * k)
    this.sun.intensity = s.sunIntensity * THREE.MathUtils.clamp((s.sunElevation + 2) / 12, 0, 1)
  }

  private gen(): THREE.PMREMGenerator {
    return (this.pmrem ??= new THREE.PMREMGenerator(this.renderer))
  }

  private setTarget(t: THREE.WebGLRenderTarget | null): void {
    if (this.envTarget && this.envTarget !== t) this.envTarget.dispose()
    this.envTarget = t
  }

  private rebuild(key: string, s: EnvSettings, now: number): void {
    if (s.source === 'room') {
      const room = new RoomEnvironment()
      this.setTarget(this.gen().fromScene(room, 0.04))
      room.dispose()
      this.done(key, now)
    } else if (s.source === 'sky') {
      if (!this.sky) {
        this.sky = new Sky()
        this.sky.scale.setScalar(50)
        this.skyScene = new THREE.Scene()
        this.skyScene.add(this.sky)
      }
      const u = this.sky.material.uniforms
      u.turbidity.value = s.haze
      u.rayleigh.value = 3
      u.mieCoefficient.value = 0.005
      u.mieDirectionalG.value = 0.8
      if (u.cloudCoverage) u.cloudCoverage.value = s.clouds
      u.sunPosition.value.copy(sunDirection(s.sunElevation, s.sunAzimuth))
      this.setTarget(this.gen().fromScene(this.skyScene!, 0, 0.1, 100))
      this.done(key, now)
    } else {
      this.rebuildHdri(key, s.hdriUrl, now)
    }
  }

  private done(key: string, now: number): void {
    this.builtKey = key
    this.lastBuild = now
    this.status = 'ready'
    this.error = ''
  }

  private rebuildHdri(key: string, url: string, now: number): void {
    if (!url) {
      this.setTarget(null)
      this.builtKey = key
      this.status = 'needs a file'
      this.error = ''
      return
    }
    if (this.hdri?.url === url) {
      // Loaded (or failed) already: build from it.
      if (this.hdri.texture) {
        this.setTarget(this.gen().fromEquirectangular(this.hdri.texture))
        this.done(key, now)
      } else if (this.hdri.error) {
        this.builtKey = key
        this.status = 'failed'
        this.error = this.hdri.error
      }
      return
    }
    // Start a load; the light stays as it was until it arrives.
    this.hdri?.texture?.dispose()
    const entry = { url, texture: null as THREE.DataTexture | null, error: '' }
    this.hdri = entry
    this.status = 'loading'
    const token = ++this.loadToken
    new HDRLoader().loadAsync(url).then(
      (tex) => {
        if (token !== this.loadToken) { tex.dispose(); return }
        tex.mapping = THREE.EquirectangularReflectionMapping
        entry.texture = tex
        this.builtKey = '' // rebuild on the next frame
      },
      (err: unknown) => {
        if (token !== this.loadToken) return
        entry.error = `Couldn't load the HDRI: ${err instanceof Error ? err.message : String(err)}`
        this.builtKey = ''
      },
    )
  }

  /** Take everything this put on the scene back off (only what is still its own). */
  private detach(): void {
    const scene = this.scene
    if (!scene) return
    const tex = this.envTarget?.texture
    if (tex && scene.environment === tex) scene.environment = null
    if (tex && scene.background === tex) scene.background = null
    delete scene.userData[ENV_BACKGROUND]
    delete scene.userData[ENV_LIGHT]
    if (this.sun) {
      scene.remove(this.sun)
      scene.remove(this.sun.target)
    }
    this.scene = null
  }

  dispose(): void {
    this.detach()
    this.loadToken++
    this.setTarget(null)
    this.hdri?.texture?.dispose()
    this.hdri = null
    if (this.sky) {
      this.sky.geometry.dispose()
      this.sky.material.dispose()
      this.sky = null
      this.skyScene = null
    }
    this.sun?.shadow.map?.dispose()
    this.sun?.dispose()
    this.sun = null
    this.pmrem?.dispose()
    this.pmrem = null
    this.builtKey = ''
  }
}
