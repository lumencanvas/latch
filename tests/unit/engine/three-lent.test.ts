/** What code changed of the 3D objects it was lent (engine/hybrid/host/three/objects.ts). */
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { ThreeObjects } from '@/engine/hybrid/host/three/objects'

function scene() {
  const objects = new ThreeObjects(() => new THREE.Texture())
  const root = new THREE.Group()
  // (a value that reads as a prop's name)
  root.name = 'userData'
  const material = new THREE.MeshStandardMaterial({ color: 0x112233 })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material)
  root.add(mesh)
  const numbered = (v: object) => Number(objects.handleOf(v)!.slice('three#'.length))
  const [r, m, mat] = [root, mesh, material].map(numbered)
  const after = (code: () => void) => {
    objects.lend(Uint32Array.of(r))
    code()
    return objects.changes()
  }
  return { root, mesh, material, r, m, mat, after }
}

describe('3D objects lent to code', () => {
  it('says nothing of what code left alone', () => {
    const { after } = scene()
    expect(after(() => {})).toEqual([])
  })

  it('gives the props code changed, of the object that has them', () => {
    const { mesh, material, m, mat, after } = scene()
    expect(after(() => { mesh.position.x = 2; mesh.visible = false })).toEqual([[m, { position: [2, 0, 0], visible: false }, undefined]])
    expect(after(() => { material.color.setRGB(1, 0, 0); material.alphaTest = 0.5; material.map = null })).toEqual([[mat, { color: [1, 0, 0], alphaTest: 0.5 }, undefined]])
    expect(after(() => {})).toEqual([])
  })

  it("sees what's written into userData, and what code adds to a material", () => {
    const { root, material, r, mat, after } = scene()
    root.userData.seen = 1
    expect(after(() => { root.userData.seen = 2 })).toEqual([[r, { userData: { seen: 2 } }, undefined]])
    // A field of its own comes first or last: the ones after it are the same still.
    expect(after(() => { Object.assign(material, { glow: 3 }) })).toEqual([[mat, { glow: 3 }, undefined]])
    expect(after(() => { Reflect.deleteProperty(material, 'glow'); material.opacity = 0.25 })).toEqual([[mat, { opacity: 0.25 }, undefined]])
  })

  it('gives the children of one that has others now', () => {
    const { root, mesh, r, after } = scene()
    const other = new THREE.Object3D()
    expect(after(() => { root.add(other) })).toEqual([[r, {}, [mesh, other]]])
    expect(after(() => { root.remove(mesh) })).toEqual([[r, {}, [other]]])
  })
})
