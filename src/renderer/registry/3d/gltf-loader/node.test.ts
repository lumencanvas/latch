import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ loads: [] as Array<[string, string]>, db: new Map<string, { name: string }>() }))
vi.mock('@/services/visual/ThreeRenderer', async () => {
  const THREE = await import('three')
  return {
    THREE,
    peekThreeRenderer: () => null,
    getThreeRenderer: () => ({
      loadModel: async (url: string, format: string) => {
        h.loads.push([url, format])
        return new THREE.Group()
      },
    }),
  }
})
vi.mock('@/services/assets/AssetStorage', () => ({
  assetStorageManager: { getAssetUrl: async (id: string) => (id.startsWith('sample:') ? `/samples/${id.slice(7)}.glb` : h.db.has(id) ? 'blob:x' : null) },
}))
vi.mock('@/services/database', () => ({ assetStorage: { getById: async (id: string) => h.db.get(id) } }))

import spec from '@latch/engine-ts/nodes/3d/gltf-loader'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  resetNodeState()
  h.loads = []
  h.db.clear()
})

describe('3D Model from a file', () => {
  it('loads a picked sample from the site, as glTF', async () => {
    await runNode(spec, { nodeId: 'g1', controls: { file: 'sample:dog' } })
    await settle()
    expect(h.loads).toEqual([['/samples/dog.glb', 'gltf']])
    const out = await runNode(spec, { nodeId: 'g1', controls: { file: 'sample:dog' } })
    expect(out.get('object')).toBeTruthy()
  })

  it('reads a library file\'s format from its name, and a URL overrides the file', async () => {
    h.db.set('asset_1', { name: 'chair.fbx' })
    await runNode(spec, { nodeId: 'g2', controls: { file: 'asset_1' } })
    await settle()
    expect(h.loads).toEqual([['blob:x', 'fbx']])
    await runNode(spec, { nodeId: 'g3', controls: { file: 'asset_1', url: 'https://x.test/a.obj' } })
    await settle()
    expect(h.loads[1]).toEqual(['https://x.test/a.obj', 'obj'])
  })

  it('says so when neither is given, or the file is gone', async () => {
    expect((await runNode(spec, { nodeId: 'g4', controls: {} })).get('error')).toBe('No URL or file')
    await runNode(spec, { nodeId: 'g5', controls: { file: 'asset_gone' } })
    await settle()
    expect((await runNode(spec, { nodeId: 'g5', controls: { file: 'asset_gone' } })).get('error')).toMatch(/isn't in this browser's library/)
  })
})
