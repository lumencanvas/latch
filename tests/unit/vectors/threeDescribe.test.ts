import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { ThreeIds, describeThree, isThree } from '../../helpers/threeDescribe'
import { encodeValue } from '../../helpers/vectorRecorder'

const enc = (x: unknown) => encodeValue(x)

describe('three.js objects in vector files', () => {
  it('writes a mesh as its kind, transform, geometry parameters and material', () => {
    const mat = new THREE.MeshStandardMaterial({ color: '#ff8000', roughness: 0.25 })
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), mat)
    mesh.position.set(1, 2, 3)
    const d = describeThree(mesh, new ThreeIds(), enc)
    expect(d).toMatchObject({
      id: 1,
      kind: 'Mesh',
      position: [1, 2, 3],
      quaternion: [0, 0, 0, 1],
      scale: [1, 1, 1],
      geometry: { id: 2, kind: 'BoxGeometry', parameters: { width: 1, height: 2, depth: 3, widthSegments: 1 } },
      material: { id: 3, kind: 'MeshStandardMaterial', roughness: 0.25, metalness: 0, transparent: false },
    })
    // Linear floats, as Color.set made them from sRGB.
    const c = new THREE.Color('#ff8000')
    expect((d.material as { color: number[] }).color).toEqual([c.r, c.g, c.b])
  })

  it('numbers objects per case and writes a repeat in one value as its id', () => {
    const ids = new ThreeIds()
    const shared = new THREE.MeshBasicMaterial()
    const g = new THREE.Group()
    g.add(new THREE.Mesh(new THREE.PlaneGeometry(), shared), new THREE.Mesh(new THREE.PlaneGeometry(), shared))
    const d = describeThree(g, ids, enc) as { children: { material: Record<string, unknown> }[] }
    // The group, its first mesh, that mesh's geometry, then the material.
    expect(d.children[0].material).toMatchObject({ id: 4, kind: 'MeshBasicMaterial' })
    expect(d.children[1].material).toEqual({ id: 4 })
    // A later value in the same case: the same numbers, written in full again.
    expect(describeThree(shared, ids, enc)).toMatchObject({ id: 4, kind: 'MeshBasicMaterial' })
  })

  it('hashes long arrays and writes short ones out', () => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(300), 3))
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.5 }))
    const d = describeThree(pts, new ThreeIds(), enc) as { geometry: { attributes: { position: unknown } }; material: { size: number } }
    expect(d.geometry.attributes.position).toEqual({ itemSize: 3, count: 100, normalized: false, array: { length: 300, hash: expect.stringMatching(/^[0-9a-f]{8}$/) } })
    expect(d.material.size).toBe(0.5)
  })

  it('hashes every NaN alike, whatever its sign bit', () => {
    // x86 makes a negative NaN where Arm makes a positive one: the recording's machine isn't the replay's.
    const bits = (nan: number) => {
      const u = new Uint32Array(64).fill(0x3f800000)
      u[5] = nan
      return new Float32Array(u.buffer)
    }
    const hash = (a: Float32Array) => (describeThree(new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(a, 3))), new ThreeIds(), enc) as { geometry: { attributes: { position: { array: unknown } } } }).geometry.attributes.position.array
    expect(hash(bits(0xffc00000))).toEqual(hash(bits(0x7fc00000)))
    expect(hash(bits(0x7fc00000))).not.toEqual(hash(bits(0x3f800000)))
  })

  it('describes lights with their shadow and cameras with their lens', () => {
    const sun = new THREE.DirectionalLight(0xffffff, 2)
    sun.castShadow = true
    expect(describeThree(sun, new ThreeIds(), enc)).toMatchObject({
      kind: 'DirectionalLight', intensity: 2, castShadow: true, target: [0, 0, 0],
      shadow: { mapSize: [512, 512], bias: 0, camera: { near: 0.5, far: 500, left: -5 } },
    })
    expect(describeThree(new THREE.PerspectiveCamera(45, 2, 0.1, 50), new ThreeIds(), enc)).toMatchObject({
      kind: 'PerspectiveCamera', fov: 45, aspect: 2, near: 0.1, far: 50, zoom: 1,
    })
  })

  it('tags scene objects, materials and geometries on a wire, and leaves textures as they were', () => {
    expect(isThree(new THREE.Scene())).toBe(true)
    expect(isThree(new THREE.MeshBasicMaterial())).toBe(true)
    expect(isThree(new THREE.BoxGeometry())).toBe(true)
    expect(isThree(new THREE.Texture())).toBe(false)
    expect(encodeValue(new THREE.Group())).toMatchObject({ $three: { kind: 'Group' } })
    expect(() => encodeValue(new THREE.Texture())).toThrow()
  })
})
