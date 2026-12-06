/**
 * The asset library's storage over a map in place of IndexedDB, on the web and (with a stand-in
 * for its IPC) on the desktop. Sample handling is in samples.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ db: new Map<string, Record<string, unknown>>() }))
vi.mock('@/services/database', () => ({
  assetStorage: {
    getById: async (id: string) => h.db.get(id),
    save: async (a: Record<string, unknown>) => void h.db.set(a.id as string, a),
    delete: async (id: string) => void h.db.delete(id),
  },
}))

import { assetStorageManager } from '@/services/assets/AssetStorage'
import type { Asset } from '@/services/database'

/** What the desktop app's preload offers, writing into `disk`. */
function desktop(dir: string) {
  const disk = new Map<string, Uint8Array>()
  const assets = {
    saveFile: vi.fn(async (data: Uint8Array, filename: string) => {
      disk.set(filename, data)
      return { success: true, path: dir + filename }
    }),
    readFile: vi.fn(async (filename: string) =>
      disk.has(filename) ? { success: true, data: disk.get(filename) } : { success: false }
    ),
    deleteFile: vi.fn(async (filename: string) => ({ success: disk.delete(filename) })),
  }
  ;(window as unknown as { electronAPI?: unknown }).electronAPI = { isElectron: true, assets }
  return { disk, assets }
}

/** An `Audio` that reads a 2.5-second length (happy-dom's reads nothing). */
class FakeAudio {
  onloadedmetadata: (() => void) | null = null
  onerror: (() => void) | null = null
  duration = 2.5
  set src(_: string) {
    queueMicrotask(() => this.onloadedmetadata?.())
  }
}

let made = 0
const created: string[] = []
const revoked: string[] = []

beforeEach(() => {
  assetStorageManager.releaseUrls()
  h.db.clear()
  made = 0
  created.length = 0
  revoked.length = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/${++made}`
    created.push(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url))
  vi.stubGlobal('Audio', FakeAudio)
})
afterEach(() => {
  delete (window as unknown as { electronAPI?: unknown }).electronAPI
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const stored = (id: string, extra: Partial<Asset> = {}) => {
  const a = { id, name: id, type: 'image', mimeType: 'image/png', size: 3, tags: [], ...extra }
  h.db.set(id, a)
  return a
}

describe('the asset library on the web', () => {
  it('keeps an upload with its bytes, typed by its MIME type, with an audio file’s length', async () => {
    const wav = new File(['abc'], 'beep.wav', { type: 'audio/wav' })
    const a = await assetStorageManager.uploadAsset(wav)
    expect(a).toMatchObject({
      name: 'beep.wav',
      type: 'audio',
      mimeType: 'audio/wav',
      size: 3,
      duration: 2.5,
      tags: [],
    })
    expect(a.id).toMatch(/^asset_\d+_[a-z0-9]+$/)
    expect(a.data).toBe(wav)
    expect(a.path).toBeUndefined()
    expect(h.db.get(a.id)).toBe(a)

    const rom = await assetStorageManager.uploadAsset(new File(['x'], 'game.gb', { type: '' }))
    expect(rom.type).toBe('rom') // anything not image, video or audio: no thumbnail, no size
    expect(rom.thumbnail).toBeUndefined()
    expect(revoked).toEqual(created) // the URLs it made to measure the files are given back
  })

  it('hands out one URL per asset, and none for an asset with nothing stored', async () => {
    stored('a1', { data: new Blob(['abc']) })
    const url = await assetStorageManager.getAssetUrl('a1')
    expect(url).toBe('blob:test/1')
    expect(await assetStorageManager.getAssetUrl('a1')).toBe(url)
    expect(made).toBe(1)
    stored('empty')
    expect(await assetStorageManager.getAssetUrl('empty')).toBe(null)
    expect(await assetStorageManager.getAssetUrl('asset_unknown')).toBe(null)
  })

  it('hands out a thumbnail URL once, and none without a thumbnail', async () => {
    stored('a1', { thumbnail: new Blob(['jpg']) })
    stored('a2')
    expect(await assetStorageManager.getThumbnailUrl('a1')).toBe('blob:test/1')
    expect(await assetStorageManager.getThumbnailUrl('a1')).toBe('blob:test/1')
    expect(await assetStorageManager.getThumbnailUrl('a2')).toBe(null)
    expect(made).toBe(1)
  })

  it('deleting one gives back its URLs and removes it', async () => {
    stored('a1', { data: new Blob(['abc']), thumbnail: new Blob(['jpg']) })
    const url = await assetStorageManager.getAssetUrl('a1')
    const thumb = await assetStorageManager.getThumbnailUrl('a1')
    await assetStorageManager.deleteAsset('a1')
    expect(revoked).toEqual([url, thumb])
    expect(h.db.has('a1')).toBe(false)
    expect(await assetStorageManager.getAssetUrl('a1')).toBe(null) // not the stale cached URL
  })

  it('renames and retags, stamping the change; an unknown id changes nothing', async () => {
    const before = new Date(2020, 0, 1)
    stored('a1', { updatedAt: before, createdAt: before })
    await assetStorageManager.updateAsset('a1', { name: 'sky', tags: ['bg'] })
    const a = h.db.get('a1') as unknown as Asset
    expect(a).toMatchObject({ name: 'sky', tags: ['bg'], mimeType: 'image/png', createdAt: before })
    expect(a.updatedAt.getTime()).toBeGreaterThan(before.getTime())
    await assetStorageManager.updateAsset('nope', { name: 'x' })
    expect(h.db.has('nope')).toBe(false)
  })

  it('gives back every URL it handed out when released', async () => {
    stored('a1', { data: new Blob(['a']), thumbnail: new Blob(['t']) })
    stored('a2', { data: new Blob(['b']) })
    await assetStorageManager.getAssetUrl('a1')
    await assetStorageManager.getThumbnailUrl('a1')
    await assetStorageManager.getAssetUrl('a2')
    assetStorageManager.releaseUrls()
    expect(revoked.sort()).toEqual([...created].sort())
    await assetStorageManager.getAssetUrl('a1')
    expect(made).toBe(4) // a fresh one after release
  })
})

describe('the asset library on the desktop', () => {
  it('writes an upload to disk under its id and reads it back over IPC by file name', async () => {
    const { disk, assets } = desktop('C:\\Users\\m\\AppData\\Roaming\\latch\\assets\\')
    const a = await assetStorageManager.uploadAsset(new File(['xyz'], 'game.gb', { type: '' }))
    expect(assets.saveFile).toHaveBeenCalledWith(expect.any(Uint8Array), `${a.id}.gb`)
    expect([...disk.get(`${a.id}.gb`)!]).toEqual([120, 121, 122])
    expect(a.data).toBeUndefined() // the bytes live on disk, not in IndexedDB
    expect(a.path).toBe(`C:\\Users\\m\\AppData\\Roaming\\latch\\assets\\${a.id}.gb`)

    // app:// can't load file:// URLs: the bytes come over IPC, by name from a Windows path too
    const url = await assetStorageManager.getAssetUrl(a.id)
    expect(assets.readFile).toHaveBeenCalledWith(`${a.id}.gb`)
    expect(url).toMatch(/^blob:test\//)
  })

  it('has no URL for a file that is gone from disk', async () => {
    desktop('/Users/m/latch/assets/')
    stored('a1', { path: '/Users/m/latch/assets/a1.png' })
    expect(await assetStorageManager.getAssetUrl('a1')).toBe(null)
  })

  it('says why a file could not be written', async () => {
    const { assets } = desktop('/x/')
    assets.saveFile.mockResolvedValueOnce({ success: false, error: 'disk full' } as never)
    await expect(
      assetStorageManager.uploadAsset(new File(['x'], 'a.gb', { type: '' }))
    ).rejects.toThrow('disk full')
  })

  it('keeps a sample on disk under its id, without the colon', async () => {
    const { assets } = desktop('/x/')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('HIERARCHY'))
    const a = await assetStorageManager.addSample('sample:wave')
    expect(assets.saveFile).toHaveBeenCalledWith(expect.any(Uint8Array), 'sample_wave.bvh')
    expect(a.path).toBe('/x/sample_wave.bvh')
  })

  it('deleting one removes its file by name, from a Windows path too', async () => {
    const { assets } = desktop('')
    stored('a1', { path: '/Users/m/latch/assets/a1.png' })
    stored('a2', { path: 'C:\\Users\\m\\latch\\assets\\a2.png' })
    await assetStorageManager.deleteAsset('a1')
    await assetStorageManager.deleteAsset('a2')
    expect(assets.deleteFile.mock.calls).toEqual([['a1.png'], ['a2.png']])
    expect(h.db.size).toBe(0)
  })
})
