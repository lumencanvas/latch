import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// The library's IndexedDB as a map: the sample paths run for real over it.
const h = vi.hoisted(() => ({ db: new Map<string, Record<string, unknown>>() }))
vi.mock('@/services/database', () => ({
  assetStorage: {
    getById: async (id: string) => h.db.get(id),
    save: async (a: Record<string, unknown>) => void h.db.set(a.id as string, a),
    getAll: async () => [...h.db.values()],
  },
}))

import { SAMPLES, isSampleId, sampleById, samplesFor, sampleUrl } from '@/services/assets/samples'
import { assetStorageManager } from '@/services/assets/AssetStorage'

const publicDir = join(__dirname, '../../../../public/samples')

beforeEach(() => {
  h.db.clear()
  vi.restoreAllMocks()
})

describe('the sample catalog', () => {
  it('lists files that ship, at their real size, each with a licence and a credit', () => {
    for (const s of SAMPLES) {
      expect(isSampleId(s.id), s.id).toBe(true)
      expect(statSync(join(publicDir, s.file)).size, s.file).toBe(s.bytes)
      expect(s.licence.length, s.id).toBeGreaterThan(2)
      expect(s.credit.length, s.id).toBeGreaterThan(2)
      expect(s.kinds.length, s.id).toBeGreaterThan(0)
    }
    expect(new Set(SAMPLES.map((s) => s.id)).size).toBe(SAMPLES.length)
  })

  it('offers the robot and the maintainer to Avatar, the dog to 3D Model, the wave to Motion', () => {
    expect(samplesFor('avatar').map((s) => s.id)).toEqual(expect.arrayContaining(['sample:robot', 'sample:moheeb', 'sample:boxy']))
    expect(samplesFor('avatar').map((s) => s.id)).not.toContain('sample:dog')
    expect(samplesFor('model').map((s) => s.id)).toContain('sample:dog')
    expect(samplesFor('motion').map((s) => s.id)).toEqual(expect.arrayContaining(['sample:wave', 'sample:robot']))
    expect(samplesFor('character').map((s) => s.id)).toEqual(['sample:boxy-card'])
    expect(samplesFor('splat').map((s) => s.id)).toEqual(['sample:galaxy'])
  })
})

describe('samples in the asset library', () => {
  it('a flow naming a sample this browser has not kept reads it from the site', async () => {
    expect(await assetStorageManager.getAssetUrl('sample:robot')).toBe(sampleUrl(sampleById('sample:robot')!))
    expect(await assetStorageManager.getAssetUrl('sample:nope')).toBeNull()
    expect(await assetStorageManager.getAssetUrl('asset_123')).toBeNull()
  })

  it('adding one fetches it once and keeps it under its sample id', async () => {
    const bytes = readFileSync(join(publicDir, 'wave.bvh'))
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(bytes))
    const a = await assetStorageManager.addSample('sample:wave')
    expect(fetch).toHaveBeenCalledWith(sampleUrl(sampleById('sample:wave')!))
    expect(a).toMatchObject({ id: 'sample:wave', name: 'wave.bvh', size: bytes.length })
    expect(a.tags).toContain('sample')
    expect(h.db.has('sample:wave')).toBe(true)
    await assetStorageManager.addSample('sample:wave')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('says so when a sample does not download', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }))
    await expect(assetStorageManager.addSample('sample:dog')).rejects.toThrow(/didn't download \(404\)/)
    expect(h.db.size).toBe(0)
  })
})
