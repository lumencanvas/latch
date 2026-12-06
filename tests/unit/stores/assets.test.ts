/**
 * The asset library's store: its filtering, sorting and counts, and how its actions keep the list
 * in step with storage (stood in for here; AssetStorage.test.ts covers it).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const h = vi.hoisted(() => ({
  all: [] as unknown[],
  fail: null as Error | null,
}))
vi.mock('@/services/database', () => ({
  assetStorage: {
    getAll: async () => {
      if (h.fail) throw h.fail
      return h.all
    },
  },
}))
vi.mock('@/services/assets/AssetStorage', () => ({
  assetStorageManager: {
    uploadAsset: vi.fn(async (file: File) => {
      if (file.name.startsWith('bad')) throw new Error(`can't read ${file.name}`)
      return asset(file.name, { name: file.name })
    }),
    addSample: vi.fn(async (id: string) => {
      await Promise.resolve()
      if (id === 'sample:nope') throw new Error('no sample sample:nope')
      return asset(id)
    }),
    deleteAsset: vi.fn(async (id: string) => {
      if (id === 'locked') throw new Error('in use')
    }),
    updateAsset: vi.fn(async () => {}),
  },
}))

import { useAssetsStore } from '@/stores/assets'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import type { Asset } from '@/services/database'

function asset(id: string, extra: Partial<Asset> = {}): Asset {
  return {
    id,
    name: id,
    type: 'image',
    mimeType: 'image/png',
    size: 1,
    tags: [],
    createdAt: new Date(2026, 0, 1),
    updatedAt: new Date(2026, 0, 1),
    ...extra,
  }
}

const library = () => [
  asset('a', { name: 'Sunset.png', size: 300, createdAt: new Date(2026, 0, 3) }),
  asset('b', {
    name: 'beat.wav',
    type: 'audio',
    size: 100,
    tags: ['Drums'],
    createdAt: new Date(2026, 0, 1),
  }),
  asset('c', { name: 'clip.mp4', type: 'video', size: 200, createdAt: new Date(2026, 0, 2) }),
  asset('d', { name: 'game.gb', type: 'rom', size: 50, createdAt: new Date(2026, 0, 4) }),
]
const ids = (list: Asset[]) => list.map((a) => a.id)

let store: ReturnType<typeof useAssetsStore>
beforeEach(() => {
  setActivePinia(createPinia())
  store = useAssetsStore()
  store.assets = library()
  h.all = []
  h.fail = null
  vi.clearAllMocks()
})

describe('the asset list', () => {
  it('shows the newest first until told otherwise', () => {
    expect(ids(store.filteredAssets)).toEqual(['d', 'a', 'c', 'b'])
  })

  it('sorts by name A–Z the first time, then flips each time the same sort is picked', () => {
    store.setSortBy('name')
    expect(ids(store.filteredAssets)).toEqual(['b', 'c', 'd', 'a'])
    store.setSortBy('name')
    expect(ids(store.filteredAssets)).toEqual(['a', 'd', 'c', 'b'])
    store.setSortBy('size') // a new sort starts large to small
    expect(ids(store.filteredAssets)).toEqual(['a', 'c', 'b', 'd'])
    store.setSortBy('type')
    expect(ids(store.filteredAssets)).toEqual(['c', 'd', 'a', 'b'])
  })

  it('filters by type, and searches names and tags ignoring case', () => {
    store.setFilter('audio')
    expect(ids(store.filteredAssets)).toEqual(['b'])
    store.setFilter('all')
    store.setSearchQuery('drum')
    expect(ids(store.filteredAssets)).toEqual(['b'])
    store.setSearchQuery('SUN')
    expect(ids(store.filteredAssets)).toEqual(['a'])
    store.setSearchQuery('   ')
    expect(store.filteredAssets).toHaveLength(4)
    store.setFilter('video')
    store.setSearchQuery('sun')
    expect(store.filteredAssets).toHaveLength(0) // both apply
  })

  it('counts each type and the total size, and finds the selected one', () => {
    expect(store.assetCounts).toEqual({ all: 4, image: 1, video: 1, audio: 1, rom: 1 })
    expect(store.totalSize).toBe(650)
    store.selectAsset('c')
    expect(store.selectedAsset?.name).toBe('clip.mp4')
    expect(store.getAssetById('zz')).toBeUndefined()
  })
})

describe('keeping the list in step with storage', () => {
  it('loads the library, and says why it could not', async () => {
    h.all = [asset('x')]
    await store.loadAssets()
    expect(ids(store.assets)).toEqual(['x'])
    expect(store.loading).toBe(false)
    h.fail = new Error('IndexedDB blocked')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await store.loadAssets()
    expect(store.error).toBe('IndexedDB blocked')
    expect(store.loading).toBe(false)
  })

  it('adds uploads that worked and reports the one that did not', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    store.assets = []
    const up = await store.uploadAssets([
      new File(['1'], 'one.png'),
      new File(['2'], 'bad.png'),
      new File(['3'], 'three.png'),
    ])
    expect(ids(up)).toEqual(['one.png', 'three.png'])
    expect(ids(store.assets)).toEqual(['one.png', 'three.png'])
    // the later success doesn't hide the failure
    expect(store.error).toBe("Couldn't add bad.png: can't read bad.png")
    expect(store.loading).toBe(false)
  })

  it('keeps a sample once, even when picked twice at the same time', async () => {
    store.assets = []
    const [one, two] = await Promise.all([
      store.addSample('sample:dog'),
      store.addSample('sample:dog'),
    ])
    expect(one?.id).toBe('sample:dog')
    expect(two?.id).toBe('sample:dog')
    expect(ids(store.assets)).toEqual(['sample:dog'])
    expect(await store.addSample('sample:dog')).toBe(store.assets[0]) // already kept: no fetch
    expect(assetStorageManager.addSample).toHaveBeenCalledTimes(2)
    expect(await store.addSample('sample:nope')).toBe(null)
    expect(store.error).toBe('no sample sample:nope')
  })

  it('deleting drops it and its selection; a failed delete keeps it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    store.selectAsset('a')
    expect(await store.deleteAsset('a')).toBe(true)
    expect(ids(store.assets)).toEqual(['b', 'c', 'd'])
    expect(store.selectedAssetId).toBe(null)
    store.assets.push(asset('locked'))
    store.selectAsset('locked')
    expect(await store.deleteAsset('locked')).toBe(false)
    expect(store.getAssetById('locked')).toBeTruthy()
    expect(store.selectedAssetId).toBe('locked')
    expect(store.error).toBe('in use')
    store.clearError()
    expect(store.error).toBe(null)
  })

  it('renames in storage and in the list', async () => {
    expect(await store.updateAsset('c', { name: 'intro.mp4', tags: ['opening'] })).toBe(true)
    expect(assetStorageManager.updateAsset).toHaveBeenCalledWith('c', {
      name: 'intro.mp4',
      tags: ['opening'],
    })
    expect(store.getAssetById('c')).toMatchObject({ name: 'intro.mp4', tags: ['opening'] })
  })
})
