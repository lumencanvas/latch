/**
 * Gaussian Splat with a stand-in for Spark (the real one needs WebGL and workers; it is checked in
 * the browser). The adapter's own code runs for real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import { isLive } from '@latch/engine-ts/shared/3d/liveObjects'

// It stands a fake in for Spark, so its runs aren't the app's: the stories' (on Spark itself) are
// what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const h = vi.hoisted(() => ({
  lib: null as unknown,
  libError: null as string | null,
  made: [] as Array<{
    options: Record<string, unknown>
    dispose: () => void
    release: () => void
    fail: (e: Error) => void
  }>,
  urls: new Map<string, string>(),
  names: new Map<string, string>(),
}))

vi.mock('@/services/visual/splats', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/visual/splats')>()),
  spark: { get: () => h.lib, error: () => h.libError, load: async () => h.lib },
}))
vi.mock('@/services/assets/AssetStorage', () => ({
  assetStorageManager: { getAssetUrl: async (id: string) => h.urls.get(id) ?? null },
}))
vi.mock('@/services/database', () => ({
  assetStorage: {
    getById: async (id: string) => (h.names.has(id) ? { name: h.names.get(id) } : undefined),
  },
}))

/** Spark's SplatMesh as far as the node uses it; each load waits until the test releases it. */
class FakeSplatMesh extends THREE.Object3D {
  options: Record<string, unknown>
  initialized: Promise<FakeSplatMesh>
  numSplats = 31060
  opacity = 1
  recolor = new THREE.Color(1, 1, 1)
  dispose = vi.fn()
  constructor(options: Record<string, unknown>) {
    super()
    this.options = options
    let release = () => {}
    let fail = (_e: Error) => {}
    this.initialized = new Promise((res, rej) => {
      release = () => res(this)
      fail = rej
    })
    h.made.push({ options, dispose: this.dispose, release, fail })
  }
}
class FakeSparkRenderer extends THREE.Mesh {
  renderer: unknown
  dispose = vi.fn()
  constructor({ renderer }: { renderer: unknown }) {
    super()
    this.renderer = renderer
  }
}
const fakeLib = {
  SparkRenderer: FakeSparkRenderer,
  SplatMesh: FakeSplatMesh,
  SplatFileType: {
    PLY: 'ply',
    SPZ: 'spz',
    SPLAT: 'splat',
    KSPLAT: 'ksplat',
    PCSOGSZIP: 'pcsogszip',
  },
}

const { default: spec, splatStates } = await import('@latch/engine-ts/nodes/3d/splat-3d')

const flush = () => new Promise((r) => setTimeout(r, 0))
const frame = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 's1', inputs, controls })
const state = () => splatStates.get('s1')!
const meshOf = () => state().mesh as unknown as FakeSplatMesh | null

beforeEach(() => {
  resetNodeState()
  h.lib = fakeLib
  h.libError = null
  h.made.length = 0
  h.urls.clear()
  h.names.clear()
  vi.restoreAllMocks()
})

describe('Gaussian Splat', () => {
  it('says what to give it, and outputs one group either way', async () => {
    const out = await frame()
    expect(out.get('object')).toBeInstanceOf(THREE.Group)
    expect(isLive(out.get('object') as THREE.Group)).toBe(true) // Group 3D holds it, not a copy
    expect(out.get('count')).toBe(0)
    expect(out.get('status')).toMatch(/Paste a URL or pick a file/)
    expect(h.made).toHaveLength(0)
  })

  it('says why when Spark itself would not load', async () => {
    h.lib = null
    h.libError =
      "Couldn't load Spark, for Gaussian splats. If LATCH was just updated, reload the page."
    const out = await frame({ url: 'https://x.test/a.spz' })
    expect(out.get('_error')).toBe(h.libError)
    expect(out.get('status')).toBe(h.libError)
    h.lib = null
    h.libError = null
    expect((await frame({ url: 'https://x.test/a.spz' })).get('status')).toBe('Loading Spark…')
  })

  it('loads a URL once, then shows its splats the right way up', async () => {
    const loading = await frame({ url: 'https://x.test/room.splat' })
    expect(loading.get('status')).toBe('Loading…')
    await frame({ url: 'https://x.test/room.splat' })
    expect(h.made).toHaveLength(1) // not once per frame
    expect(h.made[0].options).toMatchObject({ url: 'https://x.test/room.splat', fileType: 'splat' })
    ;(h.made[0].options.onProgress as (e: object) => void)({
      lengthComputable: true,
      loaded: 1,
      total: 4,
    })
    expect((await frame({ url: 'https://x.test/room.splat' })).get('status')).toBe('Loading… 25%')

    h.made[0].release()
    await flush()
    const out = await frame({
      url: 'https://x.test/room.splat',
      scale: 2,
      opacity: 0.5,
      tint: '#ff8000',
    })
    const st = state()
    const mesh = meshOf()!
    expect(st.group.children).toContain(mesh)
    expect(st.group.children.some((c) => c.name === 'spark-hook')).toBe(true)
    expect(mesh.rotation.x).toBeCloseTo(Math.PI) // Flip Upright is on by default
    expect(mesh.scale.x).toBe(2)
    expect(mesh.opacity).toBe(0.5)
    // the tint as display values: #ff8000's green is 128/255, not linearised to about 0.22
    expect(mesh.recolor.g).toBeCloseTo(128 / 255, 3)
    expect(out.get('count')).toBe(31060)
    expect(out.get('status')).toBe('31,060 splats')
    expect(state().group.rotation.x).toBe(0) // the group stays Transform 3D's

    await frame({ url: 'https://x.test/room.splat', flip: false })
    expect(mesh.rotation.x).toBe(0)
  })

  it('a wired URL wins over the URL control, and the chosen Format over the name', async () => {
    await frame({ url: 'https://x.test/a.spz', format: 'ksplat' }, { url: 'https://x.test/b' })
    expect(h.made[0].options).toMatchObject({ url: 'https://x.test/b', fileType: 'ksplat' })
  })

  it('an empty wired URL leaves the typed one', async () => {
    await frame({ url: ' https://x.test/a.spz ', file: 'asset_1' }, { url: '' })
    expect(h.made[0].options).toMatchObject({ url: 'https://x.test/a.spz' })
  })

  it('reads a library file itself and names it, so Spark can tell a .splat', async () => {
    h.urls.set('asset_1', 'blob:local/1')
    h.names.set('asset_1', 'garden.splat')
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Uint8Array([1, 2, 3])))
    await frame({ file: 'asset_1' })
    await flush()
    expect(fetch).toHaveBeenCalledWith('blob:local/1')
    expect(h.made[0].options.fileName).toBe('garden.splat')
    expect([...(h.made[0].options.fileBytes as Uint8Array)]).toEqual([1, 2, 3])
  })

  it('names a sample by its file (the Galaxy is galaxy.spz)', async () => {
    h.urls.set('sample:galaxy', '/samples/galaxy.spz')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array([31, 139])))
    await frame({ file: 'sample:galaxy' })
    await flush()
    expect(h.made[0].options.fileName).toBe('galaxy.spz')
  })

  it('says why a load failed, and frees what it made', async () => {
    await frame({ url: 'https://x.test/a.bin' })
    h.made[0].fail(new Error('Unable to determine file type'))
    await flush()
    const out = await frame({ url: 'https://x.test/a.bin' })
    expect(out.get('status')).toBe("Couldn't load the splat: Unable to determine file type")
    expect(out.get('_error')).toBe(out.get('status'))
    expect(h.made[0].dispose).toHaveBeenCalledTimes(1)
    expect(h.made).toHaveLength(1) // a failure latches until the source changes

    h.urls.clear()
    const missing = await frame({ file: 'asset_gone' })
    await flush()
    expect(missing.get('status')).toBe('Loading…')
    expect((await frame({ file: 'asset_gone' })).get('status')).toMatch(
      /isn't in this browser's library/
    )
  })

  it('keeps the newest of two loads, whichever finishes first', async () => {
    await frame({ url: 'https://x.test/old.spz' })
    await frame({ url: 'https://x.test/new.spz' })
    h.made[1].release()
    await flush()
    h.made[0].release() // the older one lands last
    await flush()
    expect(meshOf()!.options.url).toBe('https://x.test/new.spz')
    expect(h.made[0].dispose).toHaveBeenCalledTimes(1)
    expect(h.made[1].dispose).not.toHaveBeenCalled()
  })

  it('keeps the old splats while a new source loads, and drops them if it fails', async () => {
    await frame({ url: 'https://x.test/a.spz' })
    h.made[0].release()
    await flush()
    await frame({ url: 'https://x.test/b.spz' })
    expect(meshOf()!.options.url).toBe('https://x.test/a.spz') // still a's: no blank frame
    expect(state().group.children).toContain(state().mesh)
    h.made[1].fail(new Error('Unrecognized SPZ format'))
    await flush()
    const out = await frame({ url: 'https://x.test/b.spz' })
    expect(meshOf()).toBe(null)
    expect(h.made[0].dispose).toHaveBeenCalledTimes(1)
    expect(out.get('count')).toBe(0)
  })

  it("doesn't show an older load's failure while a newer one loads", async () => {
    await frame({ url: 'https://x.test/old.spz' })
    await frame({ url: 'https://x.test/new.spz' })
    h.made[0].fail(new Error('404'))
    await flush()
    const out = await frame({ url: 'https://x.test/new.spz' })
    expect(out.get('status')).toBe('Loading…')
    expect(out.has('_error')).toBe(false)
  })

  it('swaps the splats when the source changes, and empties when it is cleared', async () => {
    await frame({ url: 'https://x.test/a.spz' })
    h.made[0].release()
    await flush()
    await frame({ url: 'https://x.test/b.spz' })
    h.made[1].release()
    await flush()
    expect(h.made[0].dispose).toHaveBeenCalledTimes(1)
    expect(state().group.children.filter((c) => c instanceof FakeSplatMesh)).toHaveLength(1)
    const out = await frame({ url: '' })
    expect(h.made[1].dispose).toHaveBeenCalledTimes(1)
    expect(meshOf()).toBe(null)
    expect(out.get('count')).toBe(0)
  })

  it('on Stop frees its splats, leaves the scene, and lets the SparkRenderer go', async () => {
    await frame({ url: 'https://x.test/a.spz' })
    h.made[0].release()
    await flush()
    const st = state()
    const scene = new THREE.Scene()
    scene.add(st.group)
    const hook = st.group.children.find((c) => c.name === 'spark-hook') as THREE.Mesh
    // three draws the hook: the scene gets its SparkRenderer
    hook.onBeforeRender(
      {} as THREE.WebGLRenderer,
      scene,
      new THREE.Camera(),
      hook.geometry,
      hook.material as THREE.Material,
      null as never
    )
    const sr = scene.children.find((c) => c instanceof FakeSparkRenderer) as FakeSparkRenderer
    expect(sr).toBeTruthy()

    resetNodeState()
    expect(h.made[0].dispose).toHaveBeenCalledTimes(1)
    expect(st.group.parent).toBe(null)
    expect(sr.dispose).toHaveBeenCalledTimes(1)
    expect(sr.parent).toBe(null)
  })

  it('throws away a load that finishes after Stop', async () => {
    await frame({ url: 'https://x.test/a.spz' })
    const st = state()
    resetNodeState()
    h.made[0].release()
    await flush()
    expect(st.mesh).toBe(null)
    expect(h.made[0].dispose).toHaveBeenCalledTimes(1)
  })
})
