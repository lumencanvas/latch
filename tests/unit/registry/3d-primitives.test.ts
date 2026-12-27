/**
 * Cylinder, Sphere, Plane and Torus 3D: each passes its own parameters to its geometry, a wire
 * wins over its control, and changing any parameter rebuilds the geometry (Box 3D and the shared
 * mesh handling are in 3d-node-lifecycle.test.ts). Transform 3D on a real object.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'

vi.mock('@/services/visual/ThreeRenderer', async () => {
  const T = await import('three')
  // Transform 3D runs the renderer's own applyTransform (it needs no GL context).
  const { ThreeRenderer } = await vi.importActual<typeof import('@/services/visual/ThreeRenderer')>(
    '@/services/visual/ThreeRenderer'
  )
  const stub = {
    createMaterial: (o: { color?: number; side?: string } = {}) =>
      new T.MeshStandardMaterial({
        color: o.color ?? 0x808080,
        side: o.side === 'double' ? T.DoubleSide : T.FrontSide,
      }),
    applyTransform: ThreeRenderer.prototype.applyTransform,
    disposeNode: vi.fn(),
  }
  return { THREE: T, getThreeRenderer: () => stub, peekThreeRenderer: () => null }
})
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({}) }))

import cylinder from '@latch/engine-ts/nodes/3d/cylinder-3d'
import sphere from '@latch/engine-ts/nodes/3d/sphere-3d'
import plane from '@latch/engine-ts/nodes/3d/plane-3d'
import torus from '@latch/engine-ts/nodes/3d/torus-3d'
import transform from '@latch/engine-ts/nodes/3d/transform-3d'
import { disposeAll3DNodes } from '@latch/engine-ts/shared/3d/shared'
import { runNode } from '../../helpers/testNode'
import type { NodeSpec } from '@/engine/defineNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const meshOf = async (
  spec: NodeSpec,
  id: string,
  controls: Record<string, unknown>,
  inputs: Record<string, unknown> = {}
) => (await runNode(spec, { nodeId: id, controls, inputs })).get('object') as THREE.Mesh
const params = (m: THREE.Mesh) =>
  (m.geometry as THREE.BufferGeometry & { parameters: Record<string, number> }).parameters

beforeEach(() => disposeAll3DNodes())

const cases: Array<{
  name: string
  spec: NodeSpec
  type: string
  controls: Record<string, number>
  /** geometry parameter each control feeds */
  feeds: Record<string, string>
  wired: string[]
}> = [
  {
    name: 'Cylinder 3D',
    spec: cylinder,
    type: 'CylinderGeometry',
    controls: { radiusTop: 0.2, radiusBottom: 0.7, height: 2, radialSegments: 12 },
    feeds: {
      radiusTop: 'radiusTop',
      radiusBottom: 'radiusBottom',
      height: 'height',
      radialSegments: 'radialSegments',
    },
    wired: ['radiusTop', 'radiusBottom', 'height'],
  },
  {
    name: 'Sphere 3D',
    spec: sphere,
    type: 'SphereGeometry',
    controls: { radius: 1.5, widthSegments: 20, heightSegments: 10 },
    feeds: { radius: 'radius', widthSegments: 'widthSegments', heightSegments: 'heightSegments' },
    wired: ['radius'],
  },
  {
    name: 'Plane 3D',
    spec: plane,
    type: 'PlaneGeometry',
    controls: { width: 3, height: 2 },
    feeds: { width: 'width', height: 'height' },
    wired: ['width', 'height'],
  },
  {
    name: 'Torus 3D',
    spec: torus,
    type: 'TorusGeometry',
    controls: { radius: 1, tube: 0.1, radialSegments: 8, tubularSegments: 40 },
    feeds: {
      radius: 'radius',
      tube: 'tube',
      radialSegments: 'radialSegments',
      tubularSegments: 'tubularSegments',
    },
    wired: ['radius', 'tube'],
  },
]

describe.each(cases)('$name', ({ spec, type, controls, feeds, wired }) => {
  it('builds its geometry from its own controls', async () => {
    const mesh = await meshOf(spec, 'p', controls)
    expect(mesh.geometry.type).toBe(type)
    for (const [control, param] of Object.entries(feeds))
      expect(params(mesh)[param]).toBe(controls[control])
  })

  it('a wire wins over its control', async () => {
    for (const port of wired) {
      const mesh = await meshOf(spec, `w-${port}`, controls, { [port]: 0.123 })
      expect(params(mesh)[feeds[port]]).toBe(0.123)
    }
  })

  it('rebuilds when any parameter changes, and only then', async () => {
    const mesh = await meshOf(spec, 'r', controls)
    let geometry = mesh.geometry
    await meshOf(spec, 'r', controls)
    expect(mesh.geometry).toBe(geometry)
    for (const control of Object.keys(feeds)) {
      const changed = { ...controls, [control]: controls[control] + 1 }
      expect(await meshOf(spec, 'r', changed)).toBe(mesh) // same mesh, new geometry
      expect(mesh.geometry).not.toBe(geometry)
      expect(params(mesh)[feeds[control]]).toBe(controls[control] + 1)
      const changedGeometry = mesh.geometry
      await meshOf(spec, 'r', controls) // back again rebuilds too
      expect(mesh.geometry).not.toBe(changedGeometry)
      geometry = mesh.geometry
    }
  })
})

it('Plane 3D shows both sides (a floor seen from below, a wall from behind)', async () => {
  const mesh = await meshOf(plane, 'two-sided', { width: 1, height: 1 })
  expect((mesh.material as THREE.Material).side).toBe(THREE.DoubleSide)
})

describe('Transform 3D', () => {
  it('moves, turns (in degrees) and scales the object it is given, and says so', async () => {
    const box = new THREE.Object3D()
    const out = await runNode(transform, {
      inputs: { object: box, rotY: 90 },
      controls: {
        posX: 1,
        posY: 2,
        posZ: 3,
        rotX: 45,
        rotY: 10,
        rotZ: -30,
        scaleX: 2,
        scaleY: 3,
        scaleZ: 4,
      },
    })
    expect(out.get('object')).toBe(box)
    expect(box.position.toArray()).toEqual([1, 2, 3])
    expect(box.rotation.x).toBeCloseTo(Math.PI / 4)
    expect(box.rotation.y).toBeCloseTo(Math.PI / 2) // the wire, not the control
    expect(box.rotation.z).toBeCloseTo(-Math.PI / 6)
    expect(box.scale.toArray()).toEqual([2, 3, 4])
    expect(out.get('transform')).toEqual({
      position: { x: 1, y: 2, z: 3 },
      rotation: { x: 45, y: 90, z: -30 },
      scale: { x: 2, y: 3, z: 4 },
    })
  })

  it('leaves an object at rest with nothing set, and outputs nothing without one', async () => {
    const o = new THREE.Object3D()
    o.position.set(5, 5, 5)
    await runNode(transform, { inputs: { object: o } })
    expect(o.position.toArray()).toEqual([0, 0, 0])
    expect(o.scale.toArray()).toEqual([1, 1, 1])
    const none = await runNode(transform, {})
    expect([none.get('object'), none.get('transform')]).toEqual([null, null])
  })
})
