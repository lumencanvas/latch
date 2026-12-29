/** Instances 3D's executor: what it lays out, how values drive it, and what it frees. */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'

vi.mock('@/services/visual/ThreeRenderer', async (orig) => ({
  ...(await orig<typeof import('@/services/visual/ThreeRenderer')>()),
  getThreeRenderer: () => ({
    createMaterial: (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o),
  }),
  peekThreeRenderer: () => null,
}))

import spec, { blendHue, layoutPositions } from '@latch/engine-ts/nodes/3d/instances-3d'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const frame = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'inst', controls, inputs })
const meshOf = (out: Map<string, unknown>) => out.get('object') as THREE.InstancedMesh
/** Copy i's position, scale and colour. */
function copy(mesh: THREE.InstancedMesh, i: number) {
  const m = new THREE.Matrix4()
  mesh.getMatrixAt(i, m)
  const p = new THREE.Vector3()
  const q = new THREE.Quaternion()
  const s = new THREE.Vector3()
  m.decompose(p, q, s)
  const c = new THREE.Color()
  mesh.getColorAt(i, c)
  return { p, s, c }
}
const near = (a: THREE.Vector3, x: number, y: number, z: number) => {
  expect(a.x).toBeCloseTo(x, 5)
  expect(a.y).toBeCloseTo(y, 5)
  expect(a.z).toBeCloseTo(z, 5)
}

beforeEach(() => resetNodeState())

describe('instances-3d (Instances 3D)', () => {
  it('lays out Count copies with no inputs, blending low to high colour across them', async () => {
    const out = await frame({
      count: 10,
      layout: 'ring',
      spacing: 2,
      size: 0.5,
      color: '#ff0000',
      color2: '#0000ff',
    })
    const mesh = meshOf(out)
    expect([out.get('count'), mesh.count]).toEqual([10, 10])
    const want = layoutPositions('ring', 10, 2)
    for (const i of [0, 3, 9]) near(copy(mesh, i).p, want[i].x, want[i].y, want[i].z)
    near(copy(mesh, 0).s, 0.5, 0.5, 0.5)
    const last = new THREE.Color()
    blendHue(new THREE.Color('#ff0000'), new THREE.Color('#0000ff'), 1, last)
    expect(copy(mesh, 9).c.getHex()).toBe(last.getHex())
  })

  it('Values set the count, raise each copy by its value from the ground, and colour it', async () => {
    const c = { size: 1, valueScale: 4, layout: 'line', spacing: 1 }
    const mesh = meshOf(await frame(c, { values: [0, 0.5, 1, 'x'] }))
    expect(mesh.count).toBe(4)
    const half = copy(mesh, 1)
    near(half.s, 1, 2.05, 1) // 0.05 + 0.5 × 4
    expect(half.p.y).toBeCloseTo(1.025, 5) // standing on y = 0
    near(copy(mesh, 3).s, 1, 0.05, 1) // not a number: 0
    const scaled = meshOf(await frame({ ...c, valueMode: 'scale' }, { values: [1] }))
    near(copy(scaled, 0).s, 1.2, 1.2, 1.2) // 0.2 + 1 × 4 × 0.25
  })

  it('Positions place the copies, each with its own size', async () => {
    const mesh = meshOf(
      await frame({ size: 2 }, { positions: [{ x: 1, y: 2, z: 3, s: 0.5 }, [4, 5, 6], 'junk'] })
    )
    expect(mesh.count).toBe(2)
    near(copy(mesh, 0).p, 1, 2, 3)
    near(copy(mesh, 0).s, 1, 1, 1)
    near(copy(mesh, 1).p, 4, 5, 6)
  })

  it('a raycast finds the copies where they are now, not where they were first picked', async () => {
    const ray = new THREE.Raycaster(new THREE.Vector3(5, 0, 10), new THREE.Vector3(0, 0, -1))
    const mesh = meshOf(await frame({ size: 1 }, { positions: [[0, 0, 0]] }))
    mesh.updateMatrixWorld()
    expect(ray.intersectObject(mesh)).toEqual([]) // measures its bounding sphere, at the origin
    expect(meshOf(await frame({ size: 1 }, { positions: [[5, 0, 0]] }))).toBe(mesh)
    expect(ray.intersectObject(mesh)[0]?.instanceId).toBe(0)
  })

  it('grows its buffer in steps, not every frame; a new shape rebuilds it in the same place', async () => {
    const first = meshOf(await frame({ count: 10 }))
    const scene = new THREE.Scene()
    scene.add(first)
    expect(meshOf(await frame({ count: 60 }))).toBe(first) // room for 64
    const bigger = meshOf(await frame({ count: 100 }))
    expect([bigger === first, bigger.instanceMatrix.count, bigger.parent]).toEqual([
      false,
      128,
      scene,
    ])
    expect(meshOf(await frame({ count: 9000 })).count).toBe(5000)
    const freed = vi.fn()
    const box = meshOf(await frame({ count: 10 }))
    box.geometry.addEventListener('dispose', freed)
    const sphere = meshOf(await frame({ count: 10, shape: 'sphere' }))
    expect([sphere.geometry.type, freed.mock.calls.length, sphere.parent]).toEqual([
      'SphereGeometry',
      1,
      scene,
    ])
  })

  it('wears a wired material, and its own otherwise, with Glow', async () => {
    const own = meshOf(await frame({ emissive: 1 })).material as THREE.MeshStandardMaterial
    expect(own.emissiveIntensity).toBe(0.5)
    const wired = new THREE.MeshBasicMaterial()
    expect(meshOf(await frame({}, { material: wired })).material).toBe(wired)
    expect(meshOf(await frame()).material).toBe(own)
  })

  it('on Stop frees its instance buffers, geometry and material, not a wired material', async () => {
    const wired = new THREE.MeshBasicMaterial()
    const mesh = meshOf(await frame({ count: 20 }, { material: wired }))
    await frame({ count: 20 }) // unwired: back to its own
    const own = mesh.material as THREE.Material
    const freed = { mesh: vi.fn(), geometry: vi.fn(), own: vi.fn(), wired: vi.fn() }
    mesh.addEventListener('dispose', freed.mesh) // three frees instanceMatrix and instanceColor on it
    mesh.geometry.addEventListener('dispose', freed.geometry)
    own.addEventListener('dispose', freed.own)
    wired.addEventListener('dispose', freed.wired)
    resetNodeState()
    expect(Object.values(freed).map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 0])
  })
})
