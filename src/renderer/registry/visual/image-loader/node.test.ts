/**
 * Image Loader against a stand-in `Image` (happy-dom loads none): each test finishes a load by
 * hand, so the order of events is the test's. Replaces the old copies of its logic in
 * tests/unit/executors/{visual,image-loader-assets}.test.ts, which ran no LATCH code.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Its `Image` and renderer are stand-ins of its own, not the recorders' fakes: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const h = vi.hoisted(() => ({
  urls: new Map<string, string>(),
  textures: [] as Array<{ from: unknown; dispose: ReturnType<typeof vi.fn> }>,
}))
vi.mock('@/services/visual/ThreeShaderRenderer', async (orig) => ({
  ...(await orig<typeof import('@/services/visual/ThreeShaderRenderer')>()),
  getThreeShaderRenderer: () => ({
    createTexture: (from: unknown) => {
      const t = { from, dispose: vi.fn() }
      h.textures.push(t)
      return t
    },
  }),
}))
vi.mock('@/services/assets/AssetStorage', () => ({
  assetStorageManager: { getAssetUrl: vi.fn(async (id: string) => h.urls.get(id) ?? null) },
}))

import spec from '@latch/engine-ts/nodes/visual/image-loader'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import { assetStorageManager } from '@/services/assets/AssetStorage'

class FakeImage {
  static made: FakeImage[] = []
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  crossOrigin: string | null = null
  naturalWidth = 0
  naturalHeight = 0
  src = ''
  constructor() {
    FakeImage.made.push(this)
  }
  /** The browser finished reading it. */
  load(w = 640, h = 480) {
    this.naturalWidth = w
    this.naturalHeight = h
    this.onload?.()
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const frame = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'img', controls, inputs })
const getUrl = vi.mocked(assetStorageManager.getAssetUrl)

beforeEach(() => {
  resetNodeState()
  vi.stubGlobal('Image', FakeImage)
  FakeImage.made = []
  h.urls.clear()
  h.textures.length = 0
  getUrl.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

describe('Image Loader from a URL', () => {
  it('outputs nothing, and is not loading, with no asset and no URL', async () => {
    const out = await frame({ url: '' })
    expect([out.get('texture'), out.get('width'), out.get('loading')]).toEqual([null, 0, false])
    expect(FakeImage.made).toHaveLength(0)
  })

  it('loads a URL once, then outputs its texture and size', async () => {
    expect((await frame({ url: 'https://x.test/a.png' })).get('loading')).toBe(true)
    await frame({ url: 'https://x.test/a.png' })
    expect(FakeImage.made).toHaveLength(1) // not once a frame
    const img = FakeImage.made[0]
    expect(img.src).toBe('https://x.test/a.png')
    expect(img.crossOrigin).toBe('anonymous')
    img.load(320, 200)
    const out = await frame({ url: 'https://x.test/a.png' })
    expect(out.get('texture')).toBe(h.textures[0])
    expect(h.textures[0].from).toBe(img)
    expect([out.get('width'), out.get('height'), out.get('loading')]).toEqual([320, 200, false])
  })

  it('a wired URL wins over the control, and Cross Origin "none" sets nothing', async () => {
    await frame(
      { url: 'https://x.test/control.png', crossOrigin: 'none' },
      { url: 'https://x.test/wired.png' }
    )
    expect(FakeImage.made[0].src).toBe('https://x.test/wired.png')
    expect(FakeImage.made[0].crossOrigin).toBe(null)
  })

  it('a new URL replaces the texture and frees the old one', async () => {
    await frame({ url: 'a.png' })
    FakeImage.made[0].load()
    await frame({ url: 'b.png' })
    FakeImage.made[1].load()
    const out = await frame({ url: 'b.png' })
    expect(out.get('texture')).toBe(h.textures[1])
    expect(h.textures[0].dispose).toHaveBeenCalledTimes(1)
  })

  it('Reload loads again once per press, not every frame it is held', async () => {
    await frame({ url: 'a.png' }, { trigger: 0 })
    FakeImage.made[0].load()
    await frame({ url: 'a.png' }, { trigger: 1 })
    FakeImage.made[1].load()
    await frame({ url: 'a.png' }, { trigger: 1 })
    await frame({ url: 'a.png' }, { trigger: 1 })
    expect(FakeImage.made).toHaveLength(2)
  })

  it('says why a load failed, and drops the old texture', async () => {
    await frame({ url: 'a.png' })
    FakeImage.made[0].load()
    await frame({ url: 'missing.png' })
    FakeImage.made[1].onerror?.()
    const out = await frame({ url: 'missing.png' })
    expect(out.get('_error')).toBe('Failed to load image')
    expect(out.get('texture')).toBe(null)
    expect(h.textures[0].dispose).toHaveBeenCalled()
  })
})

describe('Image Loader from the library', () => {
  it('reads an asset in place of the URL', async () => {
    h.urls.set('asset_1', 'blob:local/1')
    await frame({ assetId: 'asset_1', url: 'https://x.test/ignored.png' })
    await flush()
    expect(FakeImage.made.map((i) => i.src)).toEqual(['blob:local/1'])
    FakeImage.made[0].load(100, 50)
    await flush()
    const out = await frame({ assetId: 'asset_1', url: 'https://x.test/ignored.png' })
    expect(out.get('texture')).toBe(h.textures[0])
    expect([out.get('width'), out.get('height'), out.get('loading')]).toEqual([100, 50, false])
    await frame({ assetId: 'asset_1' })
    expect(getUrl).toHaveBeenCalledTimes(1)
  })

  it('switching to another asset loads it (the old one used to stay up)', async () => {
    h.urls.set('a', 'blob:a')
    h.urls.set('b', 'blob:b')
    await frame({ assetId: 'a' })
    await flush()
    FakeImage.made[0].load()
    await flush()
    await frame({ assetId: 'b' })
    await flush()
    expect(FakeImage.made[1]?.src).toBe('blob:b')
    FakeImage.made[1].load()
    await flush()
    expect((await frame({ assetId: 'b' })).get('texture')).toBe(h.textures[1])
    expect(h.textures[0].dispose).toHaveBeenCalledTimes(1)
  })

  it('a missing asset says so once, without asking every frame; Reload asks again', async () => {
    await frame({ assetId: 'gone' })
    await flush()
    const out = await frame({ assetId: 'gone' })
    expect(out.get('_error')).toBe('Asset not found')
    await frame({ assetId: 'gone' })
    expect(getUrl).toHaveBeenCalledTimes(1)
    await frame({ assetId: 'gone' }, { trigger: 1 })
    expect(getUrl).toHaveBeenCalledTimes(2)
  })

  it('on Stop frees its texture', async () => {
    await frame({ url: 'a.png' })
    FakeImage.made[0].load()
    await frame({ url: 'a.png' })
    resetNodeState()
    expect(h.textures[0].dispose).toHaveBeenCalledTimes(1)
    expect(FakeImage.made[0].onload).toBe(null)
  })

  it('makes no texture for a picture that arrives after Stop (nothing would free it)', async () => {
    await frame({ url: 'a.png' })
    resetNodeState()
    FakeImage.made[0].load()
    expect(h.textures).toHaveLength(0)
    // Played again: the URL loads anew, and only that load makes a texture.
    await frame({ url: 'a.png' })
    expect(FakeImage.made).toHaveLength(2)
    FakeImage.made[1].load()
    expect(h.textures).toHaveLength(1)
  })

  it('an asset arriving after Stop loads nothing, and leaves the next run its own pending load', async () => {
    h.urls.set('pic', 'blob:pic')
    let answer!: (url: string | null) => void
    getUrl.mockImplementationOnce(() => new Promise((r) => (answer = r)))
    await frame({ assetId: 'pic' })
    resetNodeState()
    await frame({ assetId: 'pic' })
    expect(getUrl).toHaveBeenCalledTimes(2)
    answer('blob:pic')
    await flush()
    // Only the second run's load made a picture; the first one's answer was dropped.
    expect(FakeImage.made).toHaveLength(1)
    await frame({ assetId: 'pic' })
    expect(getUrl).toHaveBeenCalledTimes(2) // its load is still the pending one: not asked again
    FakeImage.made[0].load()
    await flush()
    expect(h.textures).toHaveLength(1)
  })
})
