/**
 * The Spark adapter's scene bookkeeping and loading, against a stand-in for Spark: the real one
 * needs WebGL and workers (it is checked in the browser).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import {
  ensureSparkRenderer,
  loadSplat,
  releaseSparkRenderers,
  sparkHook,
  sparkRendererCount,
  splatFormatOf,
  SPLAT_MARK,
  type Spark,
} from '@/services/visual/splats'

class FakeSparkRenderer extends THREE.Mesh {
  renderer: unknown
  dispose = vi.fn()
  constructor({ renderer }: { renderer: unknown }) {
    super()
    this.renderer = renderer
  }
}

let nextLoad: () => Promise<unknown> = () => Promise.resolve()
const made: FakeSplatMesh[] = []
class FakeSplatMesh extends THREE.Object3D {
  options: Record<string, unknown>
  initialized: Promise<FakeSplatMesh>
  dispose = vi.fn()
  constructor(options: Record<string, unknown>) {
    super()
    this.options = options
    this.initialized = nextLoad().then(() => this)
    made.push(this)
  }
}

const lib = {
  SparkRenderer: FakeSparkRenderer,
  SplatMesh: FakeSplatMesh,
  SplatFileType: {
    PLY: 'ply',
    SPZ: 'spz',
    SPLAT: 'splat',
    KSPLAT: 'ksplat',
    PCSOGSZIP: 'pcsogszip',
  },
} as unknown as Spark

const rendererA = {} as THREE.WebGLRenderer
const rendererB = {} as THREE.WebGLRenderer

/** What three does when it draws the hook. */
const draw = (hook: THREE.Mesh, renderer: THREE.WebGLRenderer, scene: THREE.Scene) =>
  hook.onBeforeRender(
    renderer,
    scene,
    new THREE.Camera(),
    hook.geometry,
    hook.material as THREE.Material,
    null as never
  )

/** A scene holding a loaded splat (marked as `loadSplat` marks it). */
function sceneWithSplat(): { scene: THREE.Scene; splat: THREE.Object3D } {
  const scene = new THREE.Scene()
  const splat = new THREE.Object3D()
  splat.userData[SPLAT_MARK] = true
  scene.add(splat)
  return { scene, splat }
}

beforeEach(() => {
  made.length = 0
  nextLoad = () => Promise.resolve()
  // Leave no SparkRenderers from an earlier test behind.
  releaseSparkRenderers()
})

describe('a SparkRenderer per scene', () => {
  it('the hook gives the scene it is drawn in one SparkRenderer, made with the drawing renderer', () => {
    const { scene } = sceneWithSplat()
    const hook = sparkHook(lib)
    const before = sparkRendererCount()
    expect(hook.frustumCulled).toBe(false) // or three skips its onBeforeRender
    draw(hook, rendererA, scene)
    draw(hook, rendererA, scene)
    draw(sparkHook(lib), rendererA, scene) // a second splat node in the same scene
    const srs = scene.children.filter((c) => c instanceof FakeSparkRenderer) as FakeSparkRenderer[]
    expect(srs).toHaveLength(1)
    expect(srs[0].renderer).toBe(rendererA)
    expect(sparkRendererCount()).toBe(before + 1)
  })

  it('gives each scene its own, and replaces one made by another renderer', () => {
    const a = sceneWithSplat().scene
    const b = sceneWithSplat().scene
    const ra = ensureSparkRenderer(lib, rendererA, a)
    const rb = ensureSparkRenderer(lib, rendererA, b)
    expect(ra).not.toBe(rb)
    const again = ensureSparkRenderer(lib, rendererB, a)
    expect(again).not.toBe(ra)
    expect((ra as unknown as FakeSparkRenderer).dispose).toHaveBeenCalledTimes(1)
    expect(ra.parent).toBe(null)
    expect(again.parent).toBe(a)
  })

  it('puts it back if something took it out of the scene', () => {
    const { scene } = sceneWithSplat()
    const sr = ensureSparkRenderer(lib, rendererA, scene)
    scene.remove(sr)
    expect(ensureSparkRenderer(lib, rendererA, scene)).toBe(sr)
    expect(sr.parent).toBe(scene)
  })

  it('lets go of it only once a scene has no splats left', () => {
    const one = sceneWithSplat()
    const two = sceneWithSplat()
    const srOne = ensureSparkRenderer(lib, rendererA, one.scene) as unknown as FakeSparkRenderer
    const srTwo = ensureSparkRenderer(lib, rendererA, two.scene) as unknown as FakeSparkRenderer
    const before = sparkRendererCount()
    one.scene.remove(one.splat)
    releaseSparkRenderers()
    expect(srOne.dispose).toHaveBeenCalledTimes(1)
    expect(srOne.parent).toBe(null)
    expect(srTwo.dispose).not.toHaveBeenCalled()
    expect(srTwo.parent).toBe(two.scene)
    expect(sparkRendererCount()).toBe(before - 1)
  })

  it('finds splats nested in groups (Group 3D, Transform 3D)', () => {
    const scene = new THREE.Scene()
    const outer = new THREE.Group()
    const splat = new THREE.Object3D()
    splat.userData[SPLAT_MARK] = true
    outer.add(splat)
    scene.add(outer)
    const sr = ensureSparkRenderer(lib, rendererA, scene) as unknown as FakeSparkRenderer
    releaseSparkRenderers()
    expect(sr.dispose).not.toHaveBeenCalled()
  })
})

describe('loading a splat', () => {
  it('passes the source and format on, reports progress, and marks the result', async () => {
    const progress: number[] = []
    const mesh = await loadSplat(lib, { url: 'https://x.test/a', format: 'splat' }, (f) =>
      progress.push(f)
    )
    const opts = made[0].options as {
      url: string
      fileType: string
      onProgress: (e: { lengthComputable: boolean; loaded: number; total: number }) => void
    }
    expect(opts.url).toBe('https://x.test/a')
    expect(opts.fileType).toBe('splat')
    opts.onProgress({ lengthComputable: true, loaded: 25, total: 100 })
    opts.onProgress({ lengthComputable: false, loaded: 50, total: 0 }) // no size: nothing to say
    expect(progress).toEqual([0.25])
    expect(mesh.userData[SPLAT_MARK]).toBe(true)
  })

  it('names SOG by Spark’s name for it, and leaves the type to Spark without a format', async () => {
    await loadSplat(lib, { url: 'u', format: 'sog' })
    await loadSplat(lib, { bytes: new Uint8Array(4), fileName: 'scan.ply' })
    expect(made[0].options.fileType).toBe('pcsogszip')
    expect(made[1].options).toMatchObject({ fileType: undefined, fileName: 'scan.ply' })
  })

  it('frees what a failed load made', async () => {
    nextLoad = () => Promise.reject(new Error('Unable to determine file type'))
    await expect(loadSplat(lib, { url: 'u' })).rejects.toThrow('Unable to determine file type')
    expect(made[0].dispose).toHaveBeenCalledTimes(1)
    expect(made[0].userData[SPLAT_MARK]).toBeUndefined()
  })

  it('reads the format from a name or URL, and nothing from one without', () => {
    expect(splatFormatOf('room.SPZ')).toBe('spz')
    expect(splatFormatOf('https://x.test/a/b.splat?sig=1#x')).toBe('splat')
    expect(splatFormatOf('https://x.test/download?id=3')).toBe('')
    expect(splatFormatOf('model.glb')).toBe('')
    expect(splatFormatOf('ply')).toBe('')
  })
})
