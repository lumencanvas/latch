/** Files packed with Draco, through the loader the app uses (services/visual/gltf.ts). */
import { beforeAll, describe, expect, it } from 'vitest'
import type { BufferGeometry, Mesh, SkinnedMesh } from 'three'
import { gltfLoader } from '@/services/visual/gltf'
import { draco, dracoGltf, type DracoGltf } from '../../../helpers/dracoGltf'
import { prepareDraco } from '../../../helpers/fakeWorker'

const parse = (o?: DracoGltf) => gltfLoader().parseAsync(dracoGltf(o), '')
const values = (g: BufferGeometry, name: string) => {
  const a = g.getAttribute(name)
  return Array.from({ length: a.count }, (_, i) => Array.from({ length: a.itemSize }, (_, c) => a.getComponent(i, c)))
}

describe('Draco', () => {
  beforeAll(prepareDraco)

  it('unpacks a mesh, and keeps what is beside it', async () => {
    const card = (await parse()).scene.getObjectByName('Card') as Mesh
    expect([...card.geometry.index!.array]).toEqual([0, 1, 2, 0, 2, 3])
    expect(values(card.geometry, 'position')[1]).toEqual([1, -1, 0.25])
    expect(values(card.geometry, 'uv')).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]])
    expect(values(card.geometry, 'uv1')[2]).toEqual([0.5, 0.5])
    expect(values(card.geometry, 'color')[0]).toEqual([1, 0, 0, 1])
    expect(card.geometry.morphAttributes.position).toHaveLength(1)
  })

  it('gives a skinned mesh its joints and weights', async () => {
    const body = (await parse()).scene.getObjectByName('Skinned') as SkinnedMesh
    expect(body.isSkinnedMesh).toBe(true)
    expect(values(body.geometry, 'skinIndex')[0]).toEqual([0, 1, 0, 0])
    expect(values(body.geometry, 'skinWeight')[2]).toEqual([0.5, 0.5, 0, 0])
  })

  it('says why a file it can’t read is one', async () => {
    await expect(parse({ spoil: (b) => b.fill(0, 0, 5) })).rejects.toThrow('THREE.DRACOLoader: Decoding failed: Not a Draco file.')
    await expect(parse({ spoil: () => draco([{ kind: 'POSITION', id: 0, size: 3, values: new Float32Array(3) }]) })).rejects.toThrow('THREE.DRACOLoader: Decoding failed: Unsupported geometry type.')
    // And reads the next.
    expect((await parse()).scene.children).toHaveLength(4)
  })
})
